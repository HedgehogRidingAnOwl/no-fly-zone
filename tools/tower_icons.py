"""Generates js/tower-icons.js: SVG art for every tower, path and tier.

Run:  python3 tools/tower_icons.py
Each tower gets a role-shaped plate, hardware that grows with each upgrade,
a 3-segment tier ring (all gold at tier 4) and a small path badge.
Colours use the token @C, which the game swaps for the tower colour in data.js.
UI only: changing this never needs a SIM_VERSION bump.
"""
import math, json
GOLD = '#fff27a'; PLATE = '#0f1820'; DIM = '#24332a'; HOT = '#ffb347'

def arc(r, a0, a1):
    p0 = (r*math.cos(math.radians(a0)), r*math.sin(math.radians(a0)))
    p1 = (r*math.cos(math.radians(a1)), r*math.sin(math.radians(a1)))
    large = 1 if (a1-a0) % 360 > 180 else 0
    return f'M{p0[0]:.1f} {p0[1]:.1f} A{r} {r} 0 {large} 1 {p1[0]:.1f} {p1[1]:.1f}'

def ln(x1,y1,x2,y2,c,w=4,extra=''): return f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="{w}" stroke-linecap="round"{extra}/>'
def ci(x,y,r,fill='none',stroke='none',w=0,extra=''): return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{w}"{extra}/>'
def rc(x,y,w,h,fill,rx=1.5,extra=''): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"{extra}/>'
def pa(d,stroke='none',w=4,fill='none',extra=''): return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"{extra}/>'
def star(x,y,R,r,fill):
    pts=[]
    for i in range(10):
        a=math.radians(-90+i*36); rr=R if i%2==0 else r
        pts.append(f'{x+rr*math.cos(a):.1f},{y+rr*math.sin(a):.1f}')
    return f'<polygon points="{" ".join(pts)}" fill="{fill}"/>'
def poly(pts,fill='none',stroke='none',w=0): return f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x,y in pts)}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" stroke-linejoin="round"/>'
def burst(x,y,r,c):
    return ''.join(ln(x+r*0.45*math.cos(a),y+r*0.45*math.sin(a),x+r*math.cos(a),y+r*math.sin(a),c,2.2) for a in [i*math.pi/4 for i in range(8)])
def missile(x,y,L,W,c,head=None):
    head = head or W
    return rc(x-W/2,y-L/2+head,W,L-head,c,W/2) + poly([(x-head/2-0.5,y-L/2+head+1),(x,y-L/2-1),(x+head/2+0.5,y-L/2+head+1)],c) + poly([(x-W/2-2,y+L/2),(x-W/2,y+L/2-5),(x-W/2,y+L/2)],c)+poly([(x+W/2+2,y+L/2),(x+W/2,y+L/2-5),(x+W/2,y+L/2)],c)
def kite(x,y,s,c,ang=-45):
    # a small delta-wing interceptor pointing at `ang` degrees
    a=math.radians(ang); ca,sa=math.cos(a),math.sin(a)
    pts=[(1.5*s,0),(-s,1.1*s),(-0.5*s,0),(-s,-1.1*s)]
    return poly([(x+px*ca-py*sa,y+px*sa+py*ca) for px,py in pts],c)
def quad(x,y,s,c):
    return ln(x-s,y-s,x+s,y+s,c,2)+ln(x-s,y+s,x+s,y-s,c,2)+''.join(ci(x+dx*s,y+dy*s,s*0.55,'none',c,1.6) for dx,dy in [(-1,-1),(1,-1),(-1,1),(1,1)])

# ---------- plates ----------
def plate(kind, col, t4):
    st = col; w = 3
    if kind=='round': s = ci(0,0,29,PLATE,st,w)
    elif kind=='hull': s = rc(-31,-23,62,46,PLATE,9,f' stroke="{st}" stroke-width="{w}"') + ln(-24,-23,24,-23,st,1.2,' stroke-dasharray="3 3" opacity=".7"').replace('y1="-23"','y1="-17"').replace('y2="-23"','y2="-17"') + ln(-24,17,24,17,st,1.2,' stroke-dasharray="3 3" opacity=".7"')
    elif kind=='square': s = rc(-27,-27,54,54,PLATE,8,f' stroke="{st}" stroke-width="{w}"')
    elif kind=='hex': s = poly([(30*math.cos(math.radians(a)),30*math.sin(math.radians(a))) for a in range(-90,270,60)],PLATE,st,w)
    elif kind=='diamond': s = poly([(0,-32),(32,0),(0,32),(-32,0)],PLATE,st,w)
    elif kind=='crate': s = rc(-27,-27,54,54,PLATE,4,f' stroke="{st}" stroke-width="{w}"')
    elif kind=='octagon': s = poly([(30*math.cos(math.radians(a)),30*math.sin(math.radians(a))) for a in range(-90+22,270+22,45)],PLATE,st,w)
    elif kind=='capsule': s = rc(-32,-21,64,42,PLATE,21,f' stroke="{st}" stroke-width="{w}"')
    return s

def ring(tier, col, t4):
    # 3 segments for tiers 1-3; tier 4 turns the whole ring solid gold
    if t4: return ci(0,0,40,'none',GOLD,5.5)
    out=''
    for i in range(3):
        a0=-90+i*120+10; a1=a0+100
        out += pa(arc(40,a0,a1), col if i < tier else DIM, 5)
    return out

# ---------- path emblems (small, shown in a corner badge) ----------
def emb(name,c):
    if name=='bullets': return ''.join(ci(x,0,1.8,c) for x in (-4,0,4))
    if name=='cross': return ci(0,0,4.5,'none',c,1.8)+ln(0,-7,0,7,c,1.6)+ln(-7,0,7,0,c,1.6)
    if name=='burst': return star(0,0,6.5,2.6,c)
    if name=='radar': return pa(arc(6,200,340),c,2)+ln(0,0,0,5,c,2)
    if name=='spin': return ci(0,0,5,'none',c,1.8)+ci(0,0,1.5,c)
    if name=='bolt': return poly([(1,-7),(-4,1),(0,1),(-2,7),(4,-1),(0,-1)],c)
    if name=='rocket': return poly([(0,-7),(3,-2),(3,5),(-3,5),(-3,-2)],c)
    if name=='pair': return poly([(-3,-6),(-1,-2),(-1,6),(-5,6),(-5,-2)],c)+poly([(3,-6),(5,-2),(5,6),(1,6),(1,-2)],c)
    if name=='waves': return pa(arc(5,200,340),c,1.8)+pa(arc(8.5,210,330),c,1.8)+ci(0,2,1.6,c)
    if name=='hook': return pa('M-3 -6 L-3 2 A3 3 0 0 0 3 2',c,2)+ci(3,-4,1.6,c)
    if name=='quad': return quad(0,0,3.6,c)
    if name=='tube': return ln(-5,5,5,-5,c,3)
    if name=='chip': return rc(-4.5,-4.5,9,9,'none',1,f' stroke="{c}" stroke-width="1.8"')+ln(-7,0,-4.5,0,c,1.4)+ln(4.5,0,7,0,c,1.4)
    if name=='target': return ci(0,0,6,'none',c,1.6)+ci(0,0,2,c)
    if name=='truck': return rc(-6,-3,8,6,c,1)+rc(2,-1,4,4,c,1)
    if name=='gear': return ci(0,0,3.5,'none',c,2)+''.join(ln(4*math.cos(a),4*math.sin(a),6.5*math.cos(a),6.5*math.sin(a),c,2) for a in [i*math.pi/3 for i in range(6)])
    if name=='kites': return kite(-3,2,4,c)+kite(4,-4,4,c)
    if name=='dive': return ln(-5,-5,4,4,c,2.2)+poly([(6,6),(0,5),(5,0)],c)
    if name=='slug': return poly([(-6,3),(2,3),(6,0),(2,-3),(-6,-3)],c)
    if name=='beam': return ln(-7,0,7,0,c,1.6)+ln(-7,-4,7,-4,c,1,' opacity=".6"')+ln(-7,4,7,4,c,1,' opacity=".6"')+ci(7,0,1.8,c)
    if name=='shield': return pa('M0 -7 L6 -4 L5 3 L0 7 L-5 3 L-6 -4 Z',c,1.8)
    return ''

def badge(name, col, t4):
    st = GOLD if t4 else col
    return f'<g transform="translate(31 31)">{ci(0,0,11.5,PLATE,st,2)}{emb(name,st)}</g>'

# ---------- tower hardware ----------
def hw_hailstorm(c,p,t):
    s = pa(arc(17,20,160),c,4,extra=' opacity=".55"')  # sandbags
    n_barrels = 1
    if p==0: n_barrels = 2 if t>=1 else 1; n_barrels = 4 if t>=3 else n_barrels
    thick = 5.5 if (p==1 and t>=2) else 3.6
    L = 24 if (p==1 and t>=4) else 18
    offs = {1:[0],2:[-3,3],4:[-7,-2.4,2.4,7]}[n_barrels]
    for o in offs:
        s += ln(-6+o*0.7,4+o*0.7,-6+o*0.7+L*0.75,4+o*0.7-L*0.75,c,thick if n_barrels==1 else 3)
    s += rc(-10,-1,11,9,c,2)
    if p==0 and t>=2:
        s += ln(14,-14,24,-24,HOT,2,' stroke-dasharray="3 3"')
    if p==0 and t>=4:
        s += star(19,-19,8,3,HOT) + pa(arc(13,100,200),c,2.2,extra=' stroke-dasharray="2 2"')
    if p==1 and t>=1: s += rc(-1,-8,9,4,c,1.2,' transform="rotate(-45 3 -6)"')
    if p==1 and t>=2: s += poly([(11,-15),(16,-12),(13,-19)],HOT) if t<4 else ''
    if p==1 and t>=3: s += pa(arc(8,150,260),c,2.5,extra=' transform="translate(-6 -6)"')
    if p==1 and t>=4: s += ci(13,-13,6,'none',HOT,1.8)+ln(13,-21,13,-5,HOT,1.2)+ln(5,-13,21,-13,HOT,1.2)
    return s

def hw_thornwall(c,p,t):
    # radome housing sits off-center at the back, gun mount out front: reads as a CIWS, not a face
    s = rc(-17,-10,13,24,c,6.5,' opacity=".35"') + rc(-17,-10,13,24,'none',6.5,f' stroke="{c}" stroke-width="2.4"')
    s += rc(-6,2,14,10,c,2)  # gun mount block
    if p==1 and t>=1:  # laser
        lens = 4 + (2 if t>=3 else 0)
        s += ln(4,4,16,-12,c,3.5) + ci(17,-14,lens,'#dff6ff',c,2)
        s += ln(19,-17,28,-28,'#bfefff',1.5 if t<4 else 4, ' opacity=".9"')
        if t>=2: s += ''.join(ln(x,14,x,20,c,2) for x in (-2,3,8))
        if t>=3: s += pa(arc(7,200,340),c,2.2,extra=' transform="translate(-10 -15)"')
        if t>=4: s += star(17,-14,9,3.5,'#dff6ff')
        return s
    # rotary cannon: barrel pack runs up-right from the mount; dual turret = 2 packs side by side on one mount
    packs = [(0,0)] if not (p==0 and t>=3) else [(-3.2,-3.2),(3.2,3.2)]
    w = 6.5 if len(packs)==1 else 5
    for ox,oy in packs:
        x0,y0,x1,y1 = 4+ox,4+oy,21+ox,-13+oy
        s += ln(x0,y0,x1,y1,c,w) + ln(x0+2,y0-2,x1,y1,PLATE,1.1)  # pack with barrel seam
        if p==0 and t>=2: s += ln(x1-6,y1+6,x1-1,y1+1,c,w+3)  # muzzle jacket (higher RPM)
    if p==0 and t>=1: s += rc(9,6,8,8,c,1.2) + ln(10,10,16,10,PLATE,1)  # ammo box
    if p==0 and t>=4:  # Steel Rain: tracer fan
        for a in (-75,-45,-15):
            r=math.radians(a)
            s += ln(25+3*math.cos(r),-17+3*math.sin(r),25+15*math.cos(r),-17+15*math.sin(r),HOT,2.2,' stroke-dasharray="3 2.5"')
    return s

def hw_skyreach(c,p,t):
    if p==1 and t>=1:
        cols = [-12,-4,4,12] if t<4 else [-14,-7,0,7,14]
        rows = [-6,10] if t>=4 else [0]
        s=''
        for y in rows:
            for x in cols: s += missile(x,y,14 if t>=4 else 20,4,c)
        if t>=2 and t<4: s += pa('M-16 16 A16 6 0 0 0 16 16',c,2,extra=' opacity=".7"')
        if t>=3: s += ''.join(ci(x,(rows[0]-(7 if t>=4 else 10)),1.6,HOT) for x in cols)
        return s
    L = 26 + (4 if p==0 and t>=1 else 0)
    head = 6 + (3 if p==0 and t>=2 else 0)
    if p==0 and t>=4:
        s = missile(0,-2,36,9,c,head+3)
    else:
        s = missile(-7,-2,L,6,c,head) + missile(7,-2,L,6,c,head)
    if p==0 and t>=3: s += rc(-16,15,32,6,c,1.5) + ''.join(ln(x,15,x,21,PLATE,1) for x in range(-12,16,6))
    return s

def hw_warden(c,p,t):
    pts = [(-8,6),(8,6),(0,-7)]
    s = ''.join(ci(x,y,4,c) for x,y in pts)
    if p==0:
        if t>=1: s += ''.join(ln(x+3,y-3,x+9,y-9,c,2) for x,y in pts)
        if t>=2: s += quad(-14,-12,4.5,c)
        if t>=3: s += ''.join(ci(x,y,6.5,'none',HOT,1.4) for x,y in pts)
        if t>=4: s += quad(14,-14,4.5,c) + pa('M-6 -20 h-4 v4 M6 -20 h4 v4',HOT,1.8)
    if p==1:
        n = 0 if t==0 else (1 if t==1 else 2)
        if t>=4: n=3
        for (x,y) in pts[:n]: s += ln(x-5,y+5,x+9,y-9,c,3.2)
        if t>=3: s += ''.join(ci(x+10,y-10,1.8,HOT) for x,y in pts[:n])
        if t>=4: s += pa(arc(7,200,340),c,2.2,extra=' transform="translate(0 20)"')
    return s

def hw_bulwark(c,p,t):
    twin = p==0 and t>=3
    s = ''
    for o in ([-3,3] if twin else [0]): s += ln(o,0,o+14,-16,c,3.2)
    s += ci(0,2,9,c)
    if p==0:
        if t>=1: s += ci(20,-22,4,'none',HOT,1.6)
        if t>=2: s += pa(arc(26,-80,-10),HOT,1.6,extra=' stroke-dasharray="2 3"')
        if t>=4: s += burst(20,-22,7,HOT)+burst(6,-24,5,HOT)+burst(24,-8,5,HOT)
    if p==1:
        if t>=1: s += pa(arc(6,200,340),c,2.2,extra=' transform="translate(-18 14)"')
        if t>=2: s += pa(arc(14,110,190),c,1.8,extra=' opacity=".8"')+pa(arc(14,-10,70),c,1.8,extra=' opacity=".8"')
        if t>=3: s += ''.join(ln(x0,y0,x1,y1,HOT,1.8,' stroke-dasharray="3 2"')+ci(x1,y1,3,HOT) for x0,y0,x1,y1 in [(-11,6,-23,13),(11,6,23,13)])  # fire-control link to neighbours
        if t>=4: s += ln(-16,-8,-16,-24,c,1.8)+poly([(-16,-24),(-8,-21),(-16,-18)],GOLD)
    return s

def hw_staticveil(c,p,t):
    s = ln(0,14,0,-2,c,3) + ln(-6,14,6,14,c,3) + ci(0,-4,3,c)
    if p==0:
        n = 2 + min(t,3)
        for i in range(n): s += pa(arc(7+i*4.5,215,325),c,2,extra=' transform="translate(0 -4)" opacity="%.2f"' % (1-i*0.12))
        if t>=4: s += ci(0,0,24,'none',c,1.6,' stroke-dasharray="3 3"')
    else:
        s += pa(arc(7,215,325),c,2,extra=' transform="translate(0 -4)"')+pa(arc(11.5,215,325),c,2,extra=' transform="translate(0 -4)"')
        if t in (1,2): s += rc(12,-20,6,6,c,1)+ln(10,-17,20,-17,c,1.5)      # GPS sat
        if t==2: s += poly([(-20,-12),(-13,-24),(-6,-12)],'none',c,1.8)     # triangulation
        # Hijack / Puppet Master replace the small parts with captured drones on leashes
        if t==3: s += quad(16,-16,4,c)+ln(5,-7,12,-12,HOT,1.8)
        if t>=4: s += quad(-16,-16,4,c)+quad(16,-16,4,c)+ln(-5,-7,-12,-12,HOT,1.8)+ln(5,-7,12,-12,HOT,1.8)
    return s

def hw_overseer(c,p,t):
    mast = 10 + (6 if p==0 and t>=2 else 0)
    s = ln(0,-2,0,mast,c,3) + ln(-6,mast,6,mast,c,3) + pa(arc(10,200,340),c,3.2,extra=' transform="translate(0 -2)"') + ci(0,-6,2,c)
    if p==0:
        if t>=1: s += rc(10,4,9,9,'none',1.5,f' stroke="{c}" stroke-width="2"')
        if t>=3: s += pa(arc(6,200,340),c,2.4,extra=' transform="translate(-15 4)"')
        if t>=4: s += ''.join(ci(x,y,2.6,c) for x,y in [(-20,-16),(20,-16),(-20,18),(20,18)]) + pa('M-20 -16 L0 -6 L20 -16 M-20 18 L0 -6 L20 18',c,1.2,extra=' opacity=".7"')
    else:
        if t>=1: s += ci(16,-14,4,'none',HOT,1.6)
        if t>=2: s += ln(-22,-6,-15,-10,HOT,1.6)+ln(-12,-12,-6,-16,HOT,1.6)
        if t>=3: s += ln(0,-6,15,-13,HOT,1.4,' stroke-dasharray="2 2"')+poly([(16,-18),(20,-14),(16,-10),(12,-14)],HOT)
        if t>=4: s += ''.join(f'<ellipse cx="{x}" cy="18" rx="4.5" ry="3" fill="none" stroke="{HOT}" stroke-width="1.6"/>' for x in (-14,-7,0,7,14))
    return s

def hw_engineer(c,p,t):
    s = ln(-9,9,4,-4,c,3.6) + pa(arc(5,45,315),c,3.2,extra=' transform="translate(7 -7)"')
    if p==0:
        n = 1 if t>=1 else 0
        if t>=3: n=2
        if t>=4: n=3
        big = t>=2
        for i in range(n):
            x=-18+i*12; s += rc(x,13,8 if big else 6,6,c,1)+(rc(x+8,15,3,4,c,0.5) if big else '')
        if t>=4: s += ln(16,-4,16,-20,c,1.8)+poly([(16,-20),(24,-17),(16,-14)],GOLD)
    else:
        if t in (1,2): s += f'<g transform="translate(-14 -13)">{emb("gear",c)}</g>'
        if t==2: s += rc(10,10,12,3,c,1)+rc(10,15,12,3,c,1)
        # Workshop / Forward Repair Depot: one building around the wrench replaces the gear and planks
        if t>=3:
            fill = ' opacity=".22"' if t>=4 else ' opacity="0"'
            s = pa('M-15 16 L-15 -3 L0 -17 L15 -3 L15 16 Z',c,2.2,c,fill) + pa('M-15 16 L-15 -3 L0 -17 L15 -3 L15 16 Z',c,2.2) + s
        if t>=4: s += rc(-2.5,-23,5,5,c,1)  # roof beacon
    return s

def hw_kitehawk(c,p,t):
    # hangar dome at the bottom, kites above it
    s = pa('M-16 16 L-16 8 A16 13 0 0 1 16 8 L16 16 Z',c,2.4,c,' fill-opacity=".25"') + rc(-6,9,12,7,PLATE,1)
    if p==0:  # Air Wing: more kites in the air
        if t>=3:  # tier 3-4: one bold formation replaces the small add-ons
            pts = [(-12,-12),(0,-20),(12,-12)] if t==3 else [(-14,-10),(-5,-20),(5,-20),(14,-10)]
            s += ''.join(kite(x,y,5.5,c,-90) for x,y in pts)
            if t>=4: s += pa(arc(24,-150,-30),HOT,1.6,extra=' stroke-dasharray="2 3"')
        else:
            s += kite(0,-12,7,c,-90)
            if t>=1: s += kite(-14,-4,5,c,-90)
            if t>=2: s += ci(14,-4,3,'none',HOT,1.6)+ci(14,-4,1,HOT)  # drop tank
        return s
    if p==1:  # Strike Wing: deadlier kites
        if t>=3:
            s += kite(2,-10,9 if t>=4 else 7.5,c,45) + ln(-14,-26,-4,-16,HOT,2,' stroke-dasharray="3 2"')  # diving kite
            if t>=4: s += star(14,2,7,3,HOT)
        else:
            s += kite(0,-12,7,c,-90)
            if t>=1: s += ln(-7,-12,-7,-22,HOT,1.6)+ln(7,-12,7,-22,HOT,1.6)
            if t>=2: s += ci(0,-24,2.4,HOT)
        return s
    return s + kite(0,-12,7,c,-90)

def hw_longbow(c,p,t):
    # two rails on a diagonal, breech block at the back
    L = 22 + (6 if p==1 and t>=1 else 0)
    gap = 3.2 if not (p==1 and t>=2) else 5
    w = 2.6 if not (p==0 and t>=3) else 3.8
    ang = math.radians(-35); ux,uy = math.cos(ang),math.sin(ang); nx,ny = -uy,ux
    x0,y0 = -12,10
    s = ''
    for o in (-gap,gap):
        s += ln(round(x0+nx*o,1),round(y0+ny*o,1),round(x0+nx*o+ux*L,1),round(y0+ny*o+uy*L,1),c,w)
    s += rc(-19,4,13,13,c,2,f' transform="rotate(-35 -12 10)"')
    mx,my = round(x0+ux*L,1),round(y0+uy*L,1)
    if p==0:
        if t>=1 and t<3: s += ci(mx-ux*4,my-uy*4,2.4,HOT)  # slug in the rails
        if t>=2 and t<3: s += ''.join(rc(-24+i*5,18,3.5,6,c,0.8) for i in range(3))  # capacitor cells
        if t>=3: s += poly([(mx+ux*6,my+uy*6),(mx+nx*4,my+ny*4),(mx-nx*4,my-ny*4)],HOT)  # sabot dart
        if t>=4: s += burst(mx+ux*10,my+uy*10,8,HOT)
    if p==1:
        if t>=3:  # plasma wake trailing out of the muzzle
            s += ln(mx,my,round(mx+ux*(18 if t>=4 else 12),1),round(my+uy*(18 if t>=4 else 12),1),HOT,2 if t<4 else 3,' stroke-dasharray="3 2"' if t<4 else '')
        if t>=4: s += ci(mx,my,4,'none',HOT,1.6)
    return s

def hw_fielddepot(c,p,t):
    return rc(-14,0,12,12,c,1.5)+rc(2,0,12,12,c,1.5)+rc(-6,-13,12,12,c,1.5)

TOWERS = {
 'warden':    dict(name='Warden Team', col='#9fd36b', plate='round',   hw=hw_warden,  paths=[('Drone Hunters','quad'),('MANPADS','tube')]),
 'hailstorm': dict(name='Hailstorm HMG', col='#e8d36a', plate='round', hw=hw_hailstorm, paths=[('Volume of Fire','bullets'),('Precision','cross')]),
 'bulwark':   dict(name='Bulwark SPAAG', col='#f0a050', plate='hull',  hw=hw_bulwark, paths=[('Airburst','burst'),('Battery Command','radar')]),
 'thornwall': dict(name='Thornwall CIWS', col='#7fd0ff', plate='round',hw=hw_thornwall, paths=[('Rotary Cannon','spin'),('Directed Energy','bolt')]),
 'skyreach':  dict(name='Skyreach SAM', col='#ff8fb0', plate='square', hw=hw_skyreach, paths=[('Long Range','rocket'),('Point Defense','pair')]),
 'kitehawk':  dict(name='Kitehawk Hangar', col='#8fa8ff', plate='octagon', hw=hw_kitehawk, paths=[('Air Wing','kites'),('Strike Wing','dive')]),
 'longbow':   dict(name='Longbow Railgun', col='#e0e6ff', plate='capsule', hw=hw_longbow, paths=[('Penetrator','slug'),('Overcharge','beam')]),
 'staticveil':dict(name='Static Veil EW', col='#c69bff', plate='hex',  hw=hw_staticveil, paths=[('Wideband Jamming','waves'),('Spoofing','hook')]),
 'overseer':  dict(name='Overseer FCR', col='#7dffd8', plate='diamond',hw=hw_overseer, paths=[('Fire Direction','chip'),('Target Analysis','target')]),
 'engineer':  dict(name='Engineer Post', col='#ffd27a', plate='diamond',hw=hw_engineer, paths=[('More Crews','truck'),('Field Workshop','gear')]),
 'fielddepot':dict(name='Field Depot', col='#d8c59a', plate='crate',  hw=hw_fielddepot, paths=[]),
}

def icon(k, p=None, t=0, size=88, ring_on=True, badge_on=None):
    if badge_on is None: badge_on = size > 44
    d = TOWERS[k]; c = d['col']; t4 = t>=4
    inner = plate(d['plate'], c, t4) + d['hw'](c, p if p is not None else -1, t if p is not None else 0)
    if ring_on and d['paths']: inner += ring(t, c, t4)
    if badge_on and p is not None and t>=1: inner += badge(d['paths'][p][1], c, t4)
    if t4: inner = inner + star(0,-41,5,2.2,GOLD)
    return f'<svg width="{size}" height="{size}" viewBox="-50 -50 100 100" aria-hidden="true">{inner}</svg>'



def build():
    import os
    out = {}
    for k, d in TOWERS.items():
        c = '@C'
        states = {}
        for p in ([None] + list(range(len(d['paths'])))):
            for t in ([0] if p is None else range(1, 5)):
                t4 = t >= 4
                art = plate(d['plate'], c, t4) + d['hw'](c, p if p is not None else -1, t)
                if d['paths']: art += ring(t, c, t4)
                if t4: art += star(0, -41, 5, 2.2, GOLD)
                b = badge(d['paths'][p][1], c, t4) if (p is not None and t >= 1) else ''
                states['-' if p is None else f'{p}{t}'] = [art, b]
        out[k] = states
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, '..', 'js', 'tower-icons.js')
    with open(path, 'w') as f:
        f.write('// Generated by tools/tower_icons.py. Do not edit by hand.\n')
        f.write('// key: "-" = no upgrades, "<path><tier>" e.g. "13" = path 1 tier 3. Value: [art, pathBadge] SVG, viewBox -50..50.\n')
        f.write('DD.TOWER_ICON_SIZE = 38;\n')
        f.write('DD.TOWER_ICONS = ' + json.dumps(out, separators=(',', ':')) + ';\n')
    print('wrote', os.path.normpath(path))

if __name__ == '__main__':
    build()
