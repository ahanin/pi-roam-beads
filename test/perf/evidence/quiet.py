import os,sys,time,subprocess,pathlib,json
root=pathlib.Path(__file__).parent
hz=os.sysconf('SC_CLK_TCK')
def cpu():
    v=list(map(int,open('/proc/stat').readline().split()[1:9]))
    return sum(v),sum(v)-v[3]
def used(pid):
    try:
        v=open(f'/proc/{pid}/stat').read().rsplit(')',1)[1].split()
        children=[]
        for f in pathlib.Path(f"/proc/{pid}/task").glob("*/children"):
            try:children.extend(f.read_text().split())
            except OSError:pass
        return sum(map(int,v[11:15]))+sum(used(i) for i in children)
    except (OSError,IndexError):return 0
start=time.monotonic(); a,b=cpu();quiet=0
while quiet<3:
    time.sleep(10);x,y=cpu();busy=(y-b)/(x-a);a,b=x,y
    print(time.ctime(),'preflight',round(busy,3),flush=True)
    quiet=quiet+1 if busy<=.15 else 0
    if time.monotonic()-start>3600:sys.exit('No quiet window within one hour')
assert subprocess.check_output(['git','rev-parse','--short=7','HEAD']).strip()==b'b143f86'
assert not subprocess.check_output(['git','status','--porcelain'])
a,b=cpu();p=subprocess.Popen(['node','test/perf/run.ts','capture',str(root/'before.json')]);samples=[]
while p.poll() is None:
    try:p.wait(timeout=5)
    except subprocess.TimeoutExpired:pass
    x,y=cpu();work=used(p.pid) if p.returncode is None else round(sum(os.times()[2:4])*hz)
    samples.append((x-a,y-b,work))
    print(time.ctime(),'total,busy,work ticks',samples[-1],flush=True)
if p.returncode:sys.exit(p.returncode)
def other(a,b):return max(0,(b[1]-a[1]-(b[2]-a[2]))/(b[0]-a[0]))
# Work ticks can disappear as Chrome descendants exit. Credit no benchmark work
# during a counter drop, and never credit more than the total busy CPU ticks.
# Keep the original end-to-end estimate as an additional mean guard.
mean=other((0,0,0),samples[-1])
observed=[(0,0,0)]
for a,b in zip([(0,0,0)]+samples,samples):
    credit=max(0,min(b[2]-a[2],b[1]-a[1]))
    observed.append((b[0],b[1],observed[-1][2]+credit))
mean=max(mean,other(observed[0],observed[-1]))
worst=max(other(a,b) for a,b in zip(observed,observed[6:]))
print('Competing CPU mean, peak 30s:',mean,worst,flush=True)
if mean>.15 or worst>.25:sys.exit('Inconclusive: competing work')
print('Capture complete',flush=True)
