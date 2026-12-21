//! Native macOS AudioToolbox AAC-LC encoder used by the macOS desktop app
//! (for consistent priming delay and AudioSpecificConfig across macOS 14+ WebKit
//! versions), plus cross-platform ESDS AudioSpecificConfig extraction tested on all targets.

/// Parse ISO 14496-1 expandable descriptor length (up to 4 bytes, 7 bits/byte).
fn read_descriptor_len(data: &[u8], pos: &mut usize) -> Option<usize> {
    let mut len = 0usize;
    for _ in 0..4 {
        let b = *data.get(*pos)?;
        *pos += 1;
        len = (len << 7) | usize::from(b & 0x7f);
        if b & 0x80 == 0 {
            return Some(len);
        }
    }
    None
}

/// Extract raw MPEG-4 `AudioSpecificConfig` bytes (tag `0x05`) from Apple's
/// `kAudioConverterCompressionMagicCookie` (typically a full `ES_Descriptor`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn extract_audio_specific_config(cookie: &[u8]) -> Result<Vec<u8>, String> {
    if cookie.is_empty() {
        return Err("AAC 编码器未返回有效配置".into());
    }
    // Accept raw 2..=5-byte AAC-LC AudioSpecificConfig if returned unwrapped.
    if cookie.len() <= 5 && cookie[0] != 0x03 && (cookie[0] >> 3) == 2 {
        return Ok(cookie.to_vec());
    }
    let mut pos = 0usize;
    while pos < cookie.len() {
        let tag = cookie[pos];
        pos += 1;
        let len = read_descriptor_len(cookie, &mut pos).ok_or("AAC 配置长度无效")?;
        let end = pos.checked_add(len).ok_or("AAC 配置越界")?;
        if end > cookie.len() {
            return Err("AAC 配置数据不完整".into());
        }
        match tag {
            0x03 => {
                // ES_Descriptor: ES_ID(2) + flags(1) + optional fields + child descriptors
                if pos + 3 > end {
                    return Err("ES_Descriptor 头不完整".into());
                }
                let flags = cookie[pos + 2];
                pos += 3;
                if flags & 0x80 != 0 {
                    pos = pos.checked_add(2).filter(|&p| p <= end).ok_or("ES 依赖字段越界")?;
                }
                if flags & 0x40 != 0 {
                    let url_len = usize::from(*cookie.get(pos).ok_or("ES URL 字段越界")?);
                    pos = pos
                        .checked_add(1 + url_len)
                        .filter(|&p| p <= end)
                        .ok_or("ES URL 长度越界")?;
                }
                if flags & 0x20 != 0 {
                    pos = pos.checked_add(2).filter(|&p| p <= end).ok_or("ES OCR 字段越界")?;
                }
                // Continue descending into child descriptors inside ES_Descriptor.
            }
            0x04 => {
                // DecoderConfigDescriptor: 13-byte fixed header + child descriptors
                if pos + 13 > end {
                    return Err("DecoderConfigDescriptor 头不完整".into());
                }
                pos += 13;
            }
            0x05 => {
                if len == 0 || len > 32 {
                    return Err("AudioSpecificConfig 长度异常".into());
                }
                return Ok(cookie[pos..end].to_vec());
            }
            _ => {
                pos = end;
            }
        }
    }
    Err("未能从 AudioToolbox Magic Cookie 提取 AudioSpecificConfig".into())
}

#[cfg(target_os = "macos")]
mod native {
    use super::extract_audio_specific_config;
    use std::{ffi::c_void, mem::size_of, ptr::null_mut};

    type OSStatus = i32;
    type AudioConverterRef = *mut c_void;

    const K_AUDIO_FORMAT_LINEAR_PCM: u32 = u32::from_be_bytes(*b"lpcm");
    const K_AUDIO_FORMAT_MPEG4_AAC: u32 = u32::from_be_bytes(*b"aac ");
    const K_AUDIO_FORMAT_FLAG_IS_FLOAT: u32 = 1 << 0;
    const K_AUDIO_FORMAT_FLAG_IS_PACKED: u32 = 1 << 3;

    const K_AUDIO_CONVERTER_ENCODE_BIT_RATE: u32 = u32::from_be_bytes(*b"brat");
    const K_AUDIO_CONVERTER_COMPRESSION_MAGIC_COOKIE: u32 = u32::from_be_bytes(*b"cmgc");
    const K_AUDIO_CONVERTER_PROPERTY_MAXIMUM_OUTPUT_PACKET_SIZE: u32 = u32::from_be_bytes(*b"xops");
    const K_AUDIO_CONVERTER_PRIME_INFO: u32 = u32::from_be_bytes(*b"prim");
    const K_AUDIO_CONVERTER_CODEC_QUALITY: u32 = u32::from_be_bytes(*b"cdqu");
    const K_AUDIO_CONVERTER_QUALITY_HIGH: u32 = 0x60;

    // Non-zero custom status signaling streaming input temporarily exhausted (Apple QA1317).
    const NEED_MORE_INPUT: OSStatus = i32::from_be_bytes(*b"phne");

    #[allow(dead_code)]
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct AudioStreamBasicDescription {
        m_sample_rate: f64,
        m_format_id: u32,
        m_format_flags: u32,
        m_bytes_per_packet: u32,
        m_frames_per_packet: u32,
        m_bytes_per_frame: u32,
        m_channels_per_frame: u32,
        m_bits_per_channel: u32,
        m_reserved: u32,
    }

    #[allow(dead_code)]
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct AudioBuffer {
        m_number_channels: u32,
        m_data_byte_size: u32,
        m_data: *mut c_void,
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct AudioBufferList {
        m_number_buffers: u32,
        m_buffers: [AudioBuffer; 1],
    }

    #[allow(dead_code)]
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct AudioStreamPacketDescription {
        m_start_offset: i64,
        m_variable_frames_in_packet: u32,
        m_data_byte_size: u32,
    }

    #[allow(dead_code)]
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct AudioConverterPrimeInfo {
        leading_frames: u32,
        trailing_frames: u32,
    }

    type AudioConverterComplexInputDataProc = unsafe extern "C" fn(
        in_audio_converter: AudioConverterRef,
        io_number_data_packets: *mut u32,
        io_data: *mut AudioBufferList,
        out_data_packet_description: *mut *mut AudioStreamPacketDescription,
        in_user_data: *mut c_void,
    ) -> OSStatus;

    #[link(name = "AudioToolbox", kind = "framework")]
    extern "C" {
        fn AudioConverterNew(
            in_source_format: *const AudioStreamBasicDescription,
            in_destination_format: *const AudioStreamBasicDescription,
            out_audio_converter: *mut AudioConverterRef,
        ) -> OSStatus;
        fn AudioConverterDispose(in_audio_converter: AudioConverterRef) -> OSStatus;
        fn AudioConverterSetProperty(
            in_audio_converter: AudioConverterRef,
            in_property_id: u32,
            in_property_data_size: u32,
            in_property_data: *const c_void,
        ) -> OSStatus;
        fn AudioConverterGetPropertyInfo(
            in_audio_converter: AudioConverterRef,
            in_property_id: u32,
            out_size: *mut u32,
            out_writable: *mut u8,
        ) -> OSStatus;
        fn AudioConverterGetProperty(
            in_audio_converter: AudioConverterRef,
            in_property_id: u32,
            io_property_data_size: *mut u32,
            out_property_data: *mut c_void,
        ) -> OSStatus;
        fn AudioConverterFillComplexBuffer(
            in_audio_converter: AudioConverterRef,
            in_input_data_proc: AudioConverterComplexInputDataProc,
            in_input_data_proc_user_data: *mut c_void,
            io_output_data_packet_size: *mut u32,
            out_output_data: *mut AudioBufferList,
            out_packet_description: *mut AudioStreamPacketDescription,
        ) -> OSStatus;
    }

    struct FeedState<'a> {
        pcm: &'a [u8],
        offset: usize,
        eof: bool,
    }

    unsafe extern "C" fn input_proc(
        _converter: AudioConverterRef,
        io_number_data_packets: *mut u32,
        io_data: *mut AudioBufferList,
        out_packet_desc: *mut *mut AudioStreamPacketDescription,
        user_data: *mut c_void,
    ) -> OSStatus {
        const BYTES_PER_FRAME: usize = 8; // Stereo f32 interleaved
        let state = &mut *(user_data as *mut FeedState<'_>);
        let available_frames = (state.pcm.len().saturating_sub(state.offset)) / BYTES_PER_FRAME;
        if available_frames == 0 {
            *io_number_data_packets = 0;
            (*io_data).m_buffers[0].m_data_byte_size = 0;
            (*io_data).m_buffers[0].m_data = null_mut();
            return if state.eof { 0 } else { NEED_MORE_INPUT };
        }
        let requested = (*io_number_data_packets as usize).max(1);
        let deliver_frames = requested.min(available_frames);
        let deliver_bytes = deliver_frames * BYTES_PER_FRAME;
        let ptr = state.pcm.as_ptr().add(state.offset) as *mut c_void;
        state.offset += deliver_bytes;
        *io_number_data_packets = deliver_frames as u32;
        (*io_data).m_number_buffers = 1;
        (*io_data).m_buffers[0].m_number_channels = 2;
        (*io_data).m_buffers[0].m_data_byte_size = deliver_bytes as u32;
        (*io_data).m_buffers[0].m_data = ptr;
        if !out_packet_desc.is_null() {
            *out_packet_desc = null_mut();
        }
        0
    }

    pub struct MacAacEncoder {
        converter: AudioConverterRef,
        max_packet_size: usize,
        leading_frames: u32,
        description: Vec<u8>,
        pending: Vec<u8>,
        pending_offset: usize,
        total_input_frames: u64,
        emitted_packets: u64,
        sequence: usize,
    }

    // SAFETY: AudioConverterRef is only accessed while holding the movie/AAC Mutex.
    unsafe impl Send for MacAacEncoder {}

    impl Drop for MacAacEncoder {
        fn drop(&mut self) {
            if !self.converter.is_null() {
                unsafe {
                    AudioConverterDispose(self.converter);
                }
                self.converter = null_mut();
            }
        }
    }

    impl MacAacEncoder {
        pub fn new(sample_rate: u32) -> Result<Self, String> {
            if sample_rate != 44100 && sample_rate != 48000 {
                return Err("AAC 编码仅支持 44.1 kHz 或 48 kHz 采样率".into());
            }
            let input = AudioStreamBasicDescription {
                m_sample_rate: f64::from(sample_rate),
                m_format_id: K_AUDIO_FORMAT_LINEAR_PCM,
                m_format_flags: K_AUDIO_FORMAT_FLAG_IS_FLOAT | K_AUDIO_FORMAT_FLAG_IS_PACKED,
                m_bytes_per_packet: 8,
                m_frames_per_packet: 1,
                m_bytes_per_frame: 8,
                m_channels_per_frame: 2,
                m_bits_per_channel: 32,
                m_reserved: 0,
            };
            let output = AudioStreamBasicDescription {
                m_sample_rate: f64::from(sample_rate),
                m_format_id: K_AUDIO_FORMAT_MPEG4_AAC,
                m_format_flags: 0,
                m_bytes_per_packet: 0,
                m_frames_per_packet: 1024,
                m_bytes_per_frame: 0,
                m_channels_per_frame: 2,
                m_bits_per_channel: 0,
                m_reserved: 0,
            };
            let mut converter: AudioConverterRef = null_mut();
            let status = unsafe { AudioConverterNew(&input, &output, &mut converter) };
            if status != 0 || converter.is_null() {
                return Err(format!("无法初始化 macOS AAC 编码器（OSStatus {status}）"));
            }
            // Wrap immediately so Drop always disposes the converter on any setup error.
            let mut encoder = Self {
                converter,
                max_packet_size: 2048,
                leading_frames: 0,
                description: Vec::new(),
                pending: Vec::new(),
                pending_offset: 0,
                total_input_frames: 0,
                emitted_packets: 0,
                sequence: 0,
            };
            let bitrate: u32 = 192_000;
            let status = unsafe {
                AudioConverterSetProperty(
                    encoder.converter,
                    K_AUDIO_CONVERTER_ENCODE_BIT_RATE,
                    size_of::<u32>() as u32,
                    (&bitrate as *const u32).cast(),
                )
            };
            if status != 0 {
                return Err(format!("无法设置 AAC 码率（OSStatus {status}）"));
            }
            let quality: u32 = K_AUDIO_CONVERTER_QUALITY_HIGH;
            let _ = unsafe {
                AudioConverterSetProperty(
                    encoder.converter,
                    K_AUDIO_CONVERTER_CODEC_QUALITY,
                    size_of::<u32>() as u32,
                    (&quality as *const u32).cast(),
                )
            };

            let mut max_packet: u32 = 0;
            let mut prop_size = size_of::<u32>() as u32;
            let status = unsafe {
                AudioConverterGetProperty(
                    encoder.converter,
                    K_AUDIO_CONVERTER_PROPERTY_MAXIMUM_OUTPUT_PACKET_SIZE,
                    &mut prop_size,
                    (&mut max_packet as *mut u32).cast(),
                )
            };
            if status == 0 && max_packet > 0 {
                encoder.max_packet_size = (max_packet as usize).max(1536);
            }

            let mut prime = AudioConverterPrimeInfo::default();
            let mut prime_size = size_of::<AudioConverterPrimeInfo>() as u32;
            let status = unsafe {
                AudioConverterGetProperty(
                    encoder.converter,
                    K_AUDIO_CONVERTER_PRIME_INFO,
                    &mut prime_size,
                    (&mut prime as *mut AudioConverterPrimeInfo).cast(),
                )
            };
            if status == 0 {
                encoder.leading_frames = prime.leading_frames;
            }

            let mut cookie_size: u32 = 0;
            let status = unsafe {
                AudioConverterGetPropertyInfo(
                    encoder.converter,
                    K_AUDIO_CONVERTER_COMPRESSION_MAGIC_COOKIE,
                    &mut cookie_size,
                    null_mut(),
                )
            };
            if status != 0 || cookie_size == 0 || cookie_size > 4096 {
                return Err(format!("无法获取 AAC 编码参数（OSStatus {status}）"));
            }
            let mut cookie = vec![0u8; cookie_size as usize];
            let status = unsafe {
                AudioConverterGetProperty(
                    encoder.converter,
                    K_AUDIO_CONVERTER_COMPRESSION_MAGIC_COOKIE,
                    &mut cookie_size,
                    cookie.as_mut_ptr().cast(),
                )
            };
            if status != 0 {
                return Err(format!("读取 AAC 编码参数失败（OSStatus {status}）"));
            }
            cookie.truncate(cookie_size as usize);
            encoder.description = extract_audio_specific_config(&cookie)?;
            Ok(encoder)
        }

        pub fn description(&self) -> &[u8] {
            &self.description
        }

        pub fn priming(&self) -> u32 {
            self.leading_frames
        }

        fn drain(&mut self, eof: bool, max_total_packets: Option<u64>) -> Result<Vec<u8>, String> {
            let mut out = Vec::new();
            let mut packet_buf = vec![0u8; self.max_packet_size];
            loop {
                if let Some(limit) = max_total_packets {
                    if self.emitted_packets >= limit {
                        break;
                    }
                }
                let mut feed = FeedState {
                    pcm: &self.pending,
                    offset: self.pending_offset,
                    eof,
                };
                let mut out_packets: u32 = 1;
                let mut out_desc = AudioStreamPacketDescription::default();
                let mut out_list = AudioBufferList {
                    m_number_buffers: 1,
                    m_buffers: [AudioBuffer {
                        m_number_channels: 2,
                        m_data_byte_size: packet_buf.len() as u32,
                        m_data: packet_buf.as_mut_ptr().cast(),
                    }],
                };
                let status = unsafe {
                    AudioConverterFillComplexBuffer(
                        self.converter,
                        input_proc,
                        (&mut feed as *mut FeedState<'_>).cast(),
                        &mut out_packets,
                        &mut out_list,
                        &mut out_desc,
                    )
                };
                self.pending_offset = feed.offset;
                if out_packets > 0 {
                    let size = if out_desc.m_data_byte_size > 0 {
                        out_desc.m_data_byte_size as usize
                    } else {
                        out_list.m_buffers[0].m_data_byte_size as usize
                    };
                    let start = out_desc.m_start_offset.max(0) as usize;
                    let end = start.saturating_add(size);
                    if size > 0 && end <= packet_buf.len() {
                        out.extend_from_slice(&(size as u32).to_le_bytes());
                        out.extend_from_slice(&packet_buf[start..end]);
                        self.emitted_packets += 1;
                    }
                }
                if status == NEED_MORE_INPUT {
                    break;
                }
                if status != 0 {
                    return Err(format!("AAC 编码失败（OSStatus {status}）"));
                }
                if out_packets == 0 {
                    break;
                }
            }
            if self.pending_offset > 0 {
                if self.pending_offset >= self.pending.len() {
                    self.pending.clear();
                } else {
                    self.pending.drain(..self.pending_offset);
                }
                self.pending_offset = 0;
            }
            Ok(out)
        }

        pub fn encode_chunk(&mut self, sequence: usize, pcm_le: &[u8]) -> Result<Vec<u8>, String> {
            const MAX_PCM_CHUNK: usize = 16 * 1024 * 1024;
            if sequence != self.sequence
                || pcm_le.is_empty()
                || pcm_le.len() > MAX_PCM_CHUNK
                || !pcm_le.len().is_multiple_of(8)
            {
                return Err("AAC 输入音频分片无效".into());
            }
            self.sequence += 1;
            self.total_input_frames += (pcm_le.len() / 8) as u64;
            self.pending.extend_from_slice(pcm_le);
            self.drain(false, None)
        }

        pub fn flush(&mut self, sequence: usize) -> Result<Vec<u8>, String> {
            if sequence != self.sequence || self.total_input_frames == 0 {
                return Err("AAC 编码状态不匹配".into());
            }
            let expected = (self.total_input_frames + u64::from(self.leading_frames)).div_ceil(1024);
            // Append enough trailing silence to flush both priming delay and MDCT lookahead.
            let pad_frames = (usize::try_from(self.leading_frames).unwrap_or(2112) + 4096) * 8;
            self.pending.resize(self.pending.len() + pad_frames, 0);
            let out = self.drain(true, Some(expected))?;
            if self.emitted_packets != expected {
                return Err(format!(
                    "AAC 输出包数不完整（预期 {expected}，实际 {}）",
                    self.emitted_packets
                ));
            }
            Ok(out)
        }
    }
}

#[cfg(target_os = "macos")]
pub use native::MacAacEncoder;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_asc_from_apple_padded_and_compact_esds() {
        // Real-world Apple AudioToolbox 4-byte expandable-length ESDS for 44.1 kHz stereo AAC-LC.
        let apple_cookie: [u8; 39] = [
            0x03, 0x80, 0x80, 0x80, 0x22, // ES_DescrTag, len 34
            0x00, 0x00, 0x00, // ES_ID=0, flags=0
            0x04, 0x80, 0x80, 0x80, 0x14, // DecoderConfigDescrTag, len 20
            0x40, 0x15, 0x00, 0x00, 0x00, // objectType=0x40, streamType=0x15, bufferSize=0
            0x00, 0x02, 0xee, 0x00, // maxBitrate=192000
            0x00, 0x02, 0xee, 0x00, // avgBitrate=192000
            0x05, 0x80, 0x80, 0x80, 0x02, // DecSpecificInfoTag, len 2
            0x12, 0x10, // AudioSpecificConfig: AAC-LC 44.1kHz stereo
            0x06, 0x80, 0x80, 0x80, 0x01, 0x02, // SLConfigDescrTag
        ];
        assert_eq!(
            extract_audio_specific_config(&apple_cookie).unwrap(),
            vec![0x12, 0x10]
        );

        // Truncated cookies must be rejected cleanly.
        assert!(extract_audio_specific_config(&apple_cookie[..20]).is_err());
        let compact_valid: [u8; 27] = [
            0x03, 0x19, 0x00, 0x02, 0x00, 0x04, 0x11, 0x40, 0x15, 0x00, 0x00, 0x00, 0x00, 0x02,
            0xee, 0x00, 0x00, 0x02, 0xee, 0x00, 0x05, 0x02, 0x11, 0x90, 0x06, 0x01, 0x02,
        ];
        assert_eq!(
            extract_audio_specific_config(&compact_valid).unwrap(),
            vec![0x11, 0x90]
        );

        // Raw 2-byte ASC fallback.
        assert_eq!(
            extract_audio_specific_config(&[0x12, 0x10]).unwrap(),
            vec![0x12, 0x10]
        );
        assert!(extract_audio_specific_config(&[]).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn encodes_stereo_sine_to_exact_aac_packets() {
        for rate in [44100u32, 48000u32] {
            let mut enc = MacAacEncoder::new(rate).unwrap();
            assert!(enc.description().len() >= 2);
            assert_eq!(enc.description()[0] >> 3, 2); // AAC-LC
            let frames = rate as usize + 137; // non-multiple of 1024
            let mut pcm = Vec::with_capacity(frames * 8);
            for i in 0..frames {
                let v = 0.25 * (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin();
                pcm.extend_from_slice(&v.to_le_bytes());
                pcm.extend_from_slice(&v.to_le_bytes());
            }
            let mid = (pcm.len() / 2) & !7;
            let mut encoded = enc.encode_chunk(0, &pcm[..mid]).unwrap();
            encoded.extend(enc.encode_chunk(1, &pcm[mid..]).unwrap());
            encoded.extend(enc.flush(2).unwrap());
            let mut count = 0u64;
            let mut pos = 0usize;
            while pos < encoded.len() {
                let len = u32::from_le_bytes(encoded[pos..pos + 4].try_into().unwrap()) as usize;
                pos += 4;
                assert!(len > 0 && pos + len <= encoded.len());
                pos += len;
                count += 1;
            }
            let expected = (frames as u64 + u64::from(enc.priming())).div_ceil(1024);
            assert_eq!(count, expected);
        }
    }
}
