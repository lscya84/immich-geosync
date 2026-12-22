import osmium as o,sys,re,json
from collections import Counter
p=sys.argv[1]
def select(t):
    name=(t.get('name:ko') or t.get('name') or '').strip()
    if not re.search('[가-힣]',name) or len(name)>40 or not re.fullmatch(r'[가-힣a-zA-Z0-9 ().·-]+',name): return
    if t.get('place') in ('island','islet') or (t.get('natural')=='coastline' and name.endswith(('도','섬','여'))): return 'island',name
    if t.get('natural') in ('beach','cape','headland','peninsula','bay','cliff','rock') or t.get('man_made') in ('lighthouse','pier','breakwater') or t.get('seamark:type') in ('harbour','light_major','light_minor') or t.get('amenity')=='ferry_terminal' or t.get('harbour')=='yes' or t.get('landuse')=='port' or t.get('water')=='harbour' or t.get('leisure')=='marina': return 'coast',name
    if name.endswith(('항','포구','해수욕장','선착장','등대','방파제','해변')) and not t.get('highway') and not t.get('building'):return 'coast',name
targets={}
features=[]
class Relations(o.SimpleHandler):
    def relation(self,r):
        tag=select(r.tags)
        if tag and r.tags.get('type')=='multipolygon':
            for m in r.members:
                if m.type=='w' and m.role in ('outer',''): targets[m.ref]=tag
class Features(o.SimpleHandler):
    def node(self,n):
        tag=select(n.tags)
        if tag and n.location.valid():features.append([*tag,[[n.location.lon,n.location.lat]]])
    def way(self,w):
        tag=targets.get(w.id) or select(w.tags)
        if tag:
            coords=[[n.lon,n.lat] for n in w.nodes if n.location.valid()]
            if coords:features.append([*tag,coords])
Relations().apply_file(p)
print('members',len(targets),flush=True)
Features().apply_file(p,locations=True,idx='flex_mem')
print(Counter(r[0] for r in features))
with open('osm.json','w') as f:json.dump(features,f,ensure_ascii=False)
