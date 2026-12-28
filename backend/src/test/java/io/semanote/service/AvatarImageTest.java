package io.semanote.service;

import io.semanote.api.ApiFailure;
import java.io.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class AvatarImageTest {
    static byte[] image(String type,int w,int h) throws IOException {
        var b = new BufferedImage(w,h,BufferedImage.TYPE_INT_RGB);
        var g = b.createGraphics(); g.setColor(Color.RED);g.fillRect(0,0,w,h);
        g.setColor(Color.BLUE);g.fillRect((w-h)/2,0,h,h);g.dispose();
        var out = new ByteArrayOutputStream();ImageIO.write(b,type,out);return out.toByteArray();
    }
    @Test void centerCropsAndNormalizesBothFormats() throws Exception {
        for (String format:new String[]{"png","jpeg"}) {
            byte[] normalized=AvatarImage.normalize(new ByteArrayInputStream(image(format,600,200)),"image/"+format);
            var b=ImageIO.read(new ByteArrayInputStream(normalized));
            assertEquals(192,b.getWidth());assertEquals(192,b.getHeight());
            assertTrue(new Color(b.getRGB(12,12)).getBlue()>220);
            assertEquals(0x89,normalized[0]&255);
        }
    }
    @Test void rejectsWrongMimeOrNonImages() throws Exception {
        assertThrows(ApiFailure.class,()->AvatarImage.normalize(new ByteArrayInputStream(image("jpeg",30,30)),"image/png"));
        assertThrows(ApiFailure.class,()->AvatarImage.normalize(new ByteArrayInputStream(new byte[60]),"image/png"));
        assertThrows(ApiFailure.class,()->AvatarImage.normalize(new ByteArrayInputStream(new byte[0]),"image/svg+xml"));
    }
    @Test void rejectsExcessiveBytesAndDimensions() throws Exception {
        assertEquals(413,assertThrows(ApiFailure.class,()->AvatarImage.normalize(
            new ByteArrayInputStream(new byte[AvatarImage.LIMIT+1]),"image/png")).status);
        assertEquals("avatarDimensions",assertThrows(ApiFailure.class,()->AvatarImage.normalize(
            new ByteArrayInputStream(image("png",8193,2)),"image/png")).code);
    }
}
