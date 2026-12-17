use image::RgbaImage;
use std::{mem::{size_of,zeroed},ptr::null_mut};
use windows_sys::Win32::{Graphics::Gdi::*,System::DataExchange::{GetClipboardData,IsClipboardFormatAvailable}};
unsafe fn bitmap_image(
    dc: HDC,
    bitmap: HBITMAP,
    width: u32,
    height: u32,
) -> Result<RgbaImage, String> {
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 40_000_000 {
        return Err(String::from("剪贴板图片尺寸无效或过大"));
    }
    let mut info: BITMAPINFO = zeroed();
    info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = width as i32;
    info.bmiHeader.biHeight = -(height as i32);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut bytes = vec![0_u8; width as usize * height as usize * 4];
    if GetDIBits(
        dc,
        bitmap,
        0,
        height,
        bytes.as_mut_ptr().cast(),
        &mut info,
        DIB_RGB_COLORS,
    ) != height as i32
    {
        return Err(String::from("读取位图像素失败"));
    }
    for pixel in bytes.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    RgbaImage::from_raw(width, height, bytes).ok_or_else(|| String::from("位图数据无效"))
}

pub(crate) fn clipboard_dib(rgba: &RgbaImage) -> Vec<u8> {
    let mut header: BITMAPV5HEADER = unsafe { zeroed() };
    header.bV5Size = size_of::<BITMAPV5HEADER>() as u32;
    header.bV5Width = rgba.width() as i32;
    header.bV5Height = -(rgba.height() as i32);
    header.bV5Planes = 1;
    header.bV5BitCount = 32;
    header.bV5Compression = BI_BITFIELDS;
    header.bV5RedMask = 0x00ff0000;
    header.bV5GreenMask = 0x0000ff00;
    header.bV5BlueMask = 0x000000ff;
    header.bV5AlphaMask = 0xff000000;
    header.bV5CSType = 0x73524742;
    let mut dib = unsafe {
        std::slice::from_raw_parts(
            (&header as *const BITMAPV5HEADER).cast::<u8>(),
            size_of::<BITMAPV5HEADER>(),
        )
        .to_vec()
    };
    for p in rgba.pixels() {
        dib.extend_from_slice(&[p[2], p[1], p[0], p[3]]);
    }
    dib
}

pub(crate) unsafe fn clipboard_bitmap() -> Result<Option<RgbaImage>, String> {
    if IsClipboardFormatAvailable(2) == 0 {
        return Ok(None);
    }
    let bitmap = GetClipboardData(2) as HBITMAP;
    let mut info: BITMAP = zeroed();
    if GetObjectW(
        bitmap,
        size_of::<BITMAP>() as i32,
        (&mut info as *mut BITMAP).cast(),
    ) == 0
    {
        return Err(String::from("读取剪贴板位图信息失败"));
    }
    let dc = GetDC(null_mut());
    if dc.is_null() {
        return Err(String::from("无法读取剪贴板位图"));
    }
    let result = bitmap_image(
        dc,
        bitmap,
        info.bmWidth as u32,
        info.bmHeight.unsigned_abs(),
    );
    ReleaseDC(null_mut(), dc);
    result.map(Some)
}
