-- Synthetic, optional classroom fixture. No user rows or credentials.
SET NAMES utf8mb4;
START TRANSACTION;
SET @demo_doc = 'aa6c0101-7ba4-4c7c-a1a4-7c8d00e41f32';
SET @demo_rev = 'ec8b1388-3854-4e37-b468-bc7fac894690';
SET @demo_text = '周六，林夏在青溪书屋举办读书会。陈晨把图册交给林夏。两人随后整理阅读笔记。';
SET @demo_time = DATE_FORMAT(UTC_TIMESTAMP(3),'%Y-%m-%dT%H:%i:%s.000Z');
INSERT INTO textDocument(id,title,currentRevisionId,sourceJson,createdAt,updatedAt)
SELECT @demo_doc,'青溪书屋读书会',@demo_rev,JSON_OBJECT('type','demo'),@demo_time,@demo_time
WHERE NOT EXISTS (SELECT 1 FROM textDocument WHERE id=@demo_doc);
INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt)
SELECT @demo_rev,@demo_doc,1,@demo_text,SHA2(@demo_text,256),@demo_time
WHERE NOT EXISTS (SELECT 1 FROM textRevision WHERE documentId=@demo_doc);
COMMIT;
