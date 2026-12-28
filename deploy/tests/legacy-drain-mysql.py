import importlib.util
import sys, time, os, threading
import re
from pathlib import Path
path=Path(__file__).resolve().parents[1]/'legacy-annotation-cutover.py'
s=importlib.util.spec_from_file_location('legacy',path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
schema=os.environ.get('SMARK_DRAIN_TEST_DATABASE','')
if not re.fullmatch(r'smark_drain_test_[a-z0-9]{1,20}',schema):
    sys.exit('Requires an explicitly named, empty, disposable smark_drain_test_* schema.')
cli=os.environ.get('MYSQL_BIN','mysql')
BASE=[cli,'--no-defaults','--protocol=tcp','--host=127.0.0.1','--port='+str(int(os.environ['MYSQL_PORT'])),'--batch','--raw','--silent','--skip-column-names','--skip-reconnect','--unbuffered']
def peer(ip): return m.Session(BASE+['--bind-address='+ip,'-u'+os.environ['MYSQL_USER'],schema])
admin=peer('127.0.0.3'); foreign=peer('127.0.0.4')
assert admin.sql('SELECT DATABASE()')==[schema]
assert admin.sql('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()')==['0'], 'requires unused schema'
admin.sql('CREATE TABLE annotationJob(id INT PRIMARY KEY,state VARCHAR(25)) ENGINE=InnoDB')
def run(fence,old,stop,kill=None):
 def cancelled(sid):
  p=peer('127.0.0.3')
  try: p.sql('KILL CONNECTION '+sid)
  except RuntimeError: pass
  finally: p.close()
 m.cutover(fence,admin,['127.0.0.2'],stop,lambda: True,kill or cancelled)
def blocked(f):
 try: f(); raise AssertionError('unexpected admission')
 except RuntimeError: pass
def nostop(): raise AssertionError('stopped accepted work')
old=peer('127.0.0.2'); old.sql('SELECT 1'); foreign.sql('SELECT 1')
old.sql("INSERT INTO annotationJob VALUES(1,'running')")
f=peer('127.0.0.3'); blocked(lambda:run(f,old,nostop)); f.close()
assert foreign.sql('SELECT 8')==['8']; old.sql("UPDATE annotationJob SET state='success' WHERE id=1")
print('PASS running job: no stop and still able to publish')
f=peer('127.0.0.3'); original=f.sql
def arrive(q,*a,**kw):
 if 'LOCK TABLES' in q: old.sql("INSERT INTO annotationJob VALUES(2,'queued')")
 return original(q,*a,**kw)
f.sql=arrive; blocked(lambda:run(f,old,nostop));old.sql("UPDATE annotationJob SET state='success' WHERE id=2")
print('PASS check/lock race: accepted arrival detected under lock')
old.sql("START TRANSACTION; INSERT INTO annotationJob VALUES(3,'queued')")
f=peer('127.0.0.3'); blocked(lambda:run(f,old,nostop));old.sql('COMMIT');old.sql("UPDATE annotationJob SET state='success' WHERE id=3")
print('PASS in-flight uncommitted submission: bounded lock timeout; old can commit')
f=peer('127.0.0.3')
def stopfailed(): raise RuntimeError('stop refused')
blocked(lambda:run(f,old,stopfailed)); old.sql("INSERT INTO annotationJob VALUES(4,'success')")
print('PASS stop error releases fence, original app can write')
f=peer('127.0.0.3'); close_result=[]
def delayed():
 try: old.sql("INSERT INTO annotationJob VALUES(5,'queued')"); close_result.append('bad')
 except (RuntimeError, BrokenPipeError): close_result.append('not accepted')
t=threading.Thread(target=delayed,daemon=True)
def stopped():
 t.start()
 for n in range(80):
  if admin.sql("SELECT count(*) FROM information_schema.PROCESSLIST WHERE HOST LIKE '127.0.0.2:%' AND STATE LIKE '%lock%'")==['1']: break
  time.sleep(.025)
 else: raise AssertionError('legacy insert did not block')
 # Some disconnected MySQL clients have an executed statement still waiting on a table.
 # Keep this exact fixture connection open as the strongest case for the retirement guard.
run(f,old,stopped)
t.join(3); assert close_result==['not accepted'],close_result
assert admin.sql('SELECT COUNT(*) FROM annotationJob')==['4']
assert foreign.sql('SELECT 42')==['42']
admin.sql('CREATE TABLE newStartup(id INT)'); admin.sql("UPDATE annotationJob SET state='interrupted' WHERE state IN ('running','queued')")
print('PASS unaccepted INSERT removed; same-account other-source preserved; new DDL/UPDATE after unlock')
admin.close();foreign.close()
