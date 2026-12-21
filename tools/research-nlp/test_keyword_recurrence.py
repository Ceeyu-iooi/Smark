"""Synthetic fixtures only. No corpus, server credentials or production dependencies."""
import csv
import json
from pathlib import Path
import tempfile
import unittest
import numpy as np
import train_keyword_recurrence as fit
import recurrence_prior as prior


class RecurrenceTest(unittest.TestCase):
    def test_split_respects_duplicate_and_width(self):
        groups = {fit.split(fit.canonical(s)) for s in ("Ａ　测试","A 测试","A  测试")}
        self.assertEqual(len(groups),1)
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"c.csv"
            with f.open("w",encoding="utf-8-sig",newline="") as h:
                w=csv.writer(h);w.writerow(("案件A","案件B","案件C"));w.writerow(("Ａ　测试","A 测试","不同"))
            self.assertEqual(sum(map(len,fit.rows_for(f).values())),2)

    def test_manifest_exclusion_is_authoritative(self):
        first,second="薄荷织成梦","云朵敲木琴"
        groups={p:[] for p in ("train","dev","test")}
        for doc in (first,second):
            groups[fit.split(doc)].append(doc)
        manifest={"unit":"unique-document","splitVersion":"smark-ds-v1","documents":[
            {"id":fit.doc_key(d),"split":fit.split(d),"eligible":d!=first} for d in (first,second)]}
        self.assertEqual([t for x in fit.apply_manifest(groups,manifest).values() for t in x],[second])
        manifest["documents"][1]["split"]="impossible"
        with self.assertRaises(ValueError):fit.apply_manifest(groups,manifest)

    def test_real_primary_metric_is_macro_mean_over_documents(self):
        data=[(np.zeros((5,10)),np.ones(5)),(np.zeros((120,10)),np.zeros(120))]
        metric,_=fit.results(data)
        self.assertEqual(metric,{"documents":2,"eligibleDocuments":1,"precisionAt5":.5,"mrrAt10":.5})

    def test_horizon_does_not_leak_into_features(self):
        prefix="青叶风铃点亮玻璃花房，瓷杯清响木桌轻摇。"
        a=fit.design(prefix+prefix)
        b=fit.design(prefix+"异"*len(prefix))
        np.testing.assert_array_equal(a[0],b[0])
        self.assertTrue(np.any(a[1]!=b[1]))

    def test_no_recurrence_is_zero_not_omitted(self):
        s,_=fit.results([(np.zeros((7,10)),np.zeros(7))])
        self.assertEqual(s,{"documents":1,"eligibleDocuments":0,"precisionAt5":0.0,"mrrAt10":0.0})

    def test_test_data_not_used_in_selection(self):
        # fit() accepts train and development only. Identical reruns select the same weights.
        docs=[fit.design("河边凉亭开满青花，小路深处风铃回响。"*4)]
        (e,a),h=fit.fit(docs,docs);(f,b),j=fit.fit(docs,docs)
        self.assertEqual((e,h),(f,j));np.testing.assert_array_equal(a,b)
        self.assertEqual(len(h),8)

    def test_bounded_extra_features_and_routing(self):
        self.assertFalse(prior.collect("海"*256+"风铃",{"风铃"}))
        words=["甲","乙","丙","风铃","不曾出现","青花"]
        doc="风铃。" + "青花。" * 4
        self.assertIs(prior.reorder(words,doc,None),words)
        w=[0.]*prior.N_FEATURES;w[1]=1.
        self.assertEqual(prior.reorder(words,doc,w),["甲","乙","丙","青花","不曾出现","风铃"])
        self.assertEqual(words[3],"风铃")

    def test_private_artifact_validates_before_use(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"h.json"
            def write(w,**extra):
                f.write_text(json.dumps(dict(schema=prior.SCHEMA,weights=w,**extra)),encoding="utf-8")
            write([0.]*10);self.assertEqual(prior.load_weights(f),[0.]*10)
            for bad in ([0.], [True]*10, [float("inf")]*10, [100.]*10):
                write(bad)
                with self.assertRaises(ValueError):prior.load_weights(f)
            write([0.]*10,words=["示例"])
            with self.assertRaises(ValueError):prior.load_weights(f)
            f.write_bytes(b"x"*4097)
            with self.assertRaises(ValueError):prior.load_weights(f)


if __name__=="__main__":
    unittest.main()
