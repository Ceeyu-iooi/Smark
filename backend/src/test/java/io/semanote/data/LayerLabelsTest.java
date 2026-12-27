package io.semanote.data;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class LayerLabelsTest {
    @Test void countOnlySuccessfulLabelledItems() throws Exception {
        var mapper = new ObjectMapper();
        var layers = mapper.createObjectNode();
        for (String task : List.of("relations","events","semantic","errors","sentiment","intent")) {
            var items = layers.putObject(task).put("status","success").putObject("result").putArray("items");
            for (int i=0;i<2;i++) items.addObject().put("label","阅读");
        }
        layers.putObject("pos").put("status","failed").putObject("result").putArray("items").addObject().put("label","NOUN");
        layers.putObject("segmentation").put("status","success").putObject("result").putArray("items").addObject().put("itemText","阅读");
        var metrics = SnapshotMetricsStore.extract(layers);
        assertEquals(7, metrics.layers().size());
        assertEquals(6, metrics.labels().size());
        metrics.labels().forEach(row -> assertEquals(2, row.itemCount()));
    }
}
