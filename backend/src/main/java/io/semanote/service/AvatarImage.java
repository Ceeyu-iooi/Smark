package io.semanote.service;

import io.semanote.api.ApiFailure;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.Locale;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

/** Normalizes a bounded PNG/JPEG to a small square PNG. No original bytes or metadata survive. */
public final class AvatarImage {
    public static final int LIMIT = 2 * 1024 * 1024;
    public static final int SIZE = 192;
    private AvatarImage() {}
    private static ApiFailure invalid() {
        return new ApiFailure(400, "invalidAvatarFile", "请选择有效的 PNG 或 JPEG 图片。");
    }
    public static byte[] normalize(InputStream input, String contentType) {
        String expected = switch ((contentType == null ? "" : contentType).split(";")[0].trim().toLowerCase(Locale.ROOT)) {
            case "image/png" -> "png";
            case "image/jpeg" -> "jpeg";
            default -> throw invalid();
        };
        try {
            byte[] bytes = input.readNBytes(LIMIT + 1);
            if (bytes.length > LIMIT) throw new ApiFailure(413, "avatarTooLarge", "头像不能超过 2 MB。");
            try (var source = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = ImageIO.getImageReaders(source);
                if (!readers.hasNext()) throw invalid();
                var reader = readers.next();
                try {
                    if (!reader.getFormatName().equalsIgnoreCase(expected)) throw invalid();
                    reader.setInput(source, true, true);
                    int w = reader.getWidth(0), h = reader.getHeight(0);
                    if (w < 1 || h < 1 || w > 8192 || h > 8192 || (long) w*h > 8_000_000)
                        throw new ApiFailure(400, "avatarDimensions", "请选择不超过 800 万像素、单边不超过 8192 像素的图片。");
                    int edge = Math.min(w,h);
                    var options = reader.getDefaultReadParam();
                    options.setSourceRegion(new Rectangle((w-edge)/2, (h-edge)/2, edge, edge));
                    int step = Math.max(1, edge / (SIZE*2));
                    options.setSourceSubsampling(step,step,0,0);
                    var image = reader.read(0,options);
                    var square = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB);
                    var g = square.createGraphics();
                    try {
                        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                        g.drawImage(image, 0, 0, SIZE, SIZE, null);
                    } finally { g.dispose(); image.flush(); }
                    var out = new ByteArrayOutputStream();
                    ImageIO.write(square, "png", out);
                    return out.toByteArray();
                } finally { reader.dispose(); }
            }
        } catch (IOException | IllegalArgumentException e) { throw invalid(); }
    }
}
