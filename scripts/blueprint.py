# Draws docs/media/blueprint.svg: python3 scripts/blueprint.py docs/media/blueprint.svg
import math
W,H=1080,1350; cx=540; o=[]; a=o.append
def ln(x1,y1,x2,y2,w=1.2,op=1,d=''): a(f'<path d="M{x1:.1f} {y1:.1f}L{x2:.1f} {y2:.1f}" stroke-width="{w}" stroke-opacity="{op}"'+(f' stroke-dasharray="{d}"' if d else '')+'/>')
def pa(d,w=1.2,op=1,x=''): a(f'<path d="{d}" stroke-width="{w}" stroke-opacity="{op}" {x}/>')
def ci(x,y,r,w=1.2,op=1,x2=''): a(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" stroke-width="{w}" stroke-opacity="{op}" {x2}/>')
def re(x,y,w,h,s=1.2,op=1,x2=''): a(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" stroke-width="{s}" stroke-opacity="{op}" {x2}/>')
def tx(x,y,t,s=17,an='start',wt=500,op=1,x2=''): a(f'<text x="{x:.1f}" y="{y:.1f}" font-size="{s}" text-anchor="{an}" font-weight="{wt}" fill="#fff" fill-opacity="{op}" stroke="none" {x2}>{t}</text>')
def arr(x,y,ang,s=8):
    p=[(x,y)]+[(x-s*math.cos(ang+k),y-s*math.sin(ang+k)) for k in(.3,-.3)]
    a('<path d="M'+'L'.join(f'{u:.1f} {v:.1f}' for u,v in p)+'Z" fill="#fff" stroke="none"/>')
def dimh(x1,x2,y,t='',s=16,up=-6):
    ln(x1,y,x2,y,.9); arr(x1,y,math.pi); arr(x2,y,0)
    if t: tx((x1+x2)/2,y+up,t,s,'middle')
def bal(n,x,y,px,py):
    d=math.hypot(px-x,py-y); ln(x+(px-x)*16/d,y+(py-y)*16/d,px,py,1.1); ci(px,py,2.6,0,1,'fill="#fff"'); ci(x,y,16,1.8,1,'fill="#071b45"'); tx(x,y+7,n,20,'middle',700)
a(f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="'FiraCode Nerd Font Mono','Noto Sans Mono',monospace" fill="none" stroke="#fff" stroke-linejoin="round">
<defs><pattern id="ha" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6" stroke="#fff" stroke-width="1.1"/></pattern>
<pattern id="hb" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><path d="M0 0V5" stroke="#fff" stroke-width=".7" stroke-opacity=".7"/></pattern>
<radialGradient id="bg" cx=".5" cy=".42" r=".85"><stop offset="0" stop-color="#0c2a66"/><stop offset="1" stop-color="#051537"/></radialGradient>
<clipPath id="ca"><circle cx="195" cy="335" r="138"/></clipPath></defs><rect width="{W}" height="{H}" fill="url(#bg)" stroke="none"/>''')
for i in range(0,W,12): ln(i,0,i,H,.6,.13 if i%60==0 else .045)
for i in range(0,H,12): ln(0,i,W,i,.6,.13 if i%60==0 else .045)
# frame with zones
re(18,18,W-36,H-36,1); re(36,36,W-72,H-72,2.4)
for i in range(6):
    x=36+(W-72)*(i+.5)/6
    for y in(32,H-22): tx(x,y,str(i+1),13,'middle')
    if i: 
        x=36+(W-72)*i/6; ln(x,18,x,36); ln(x,H-36,x,H-18)
for i in range(8):
    y=36+(H-72)*(i+.5)/8
    for x in(27,W-27): tx(x,y+5,'ABCDEFGH'[i],13,'middle')
    if i: y=36+(H-72)*i/8; ln(18,y,36,y); ln(W-36,y,W-18,y)
# ---------------- exploded stack
F='fill="#0a2558"'
K=.65; Q=.3
def iso(u,v,yc,z=0): return cx+(u-v)*K, yc-60+(u+v)*Q-z
def face(ps,w=1.2,fill='#0a2558',op=1): pa(poly2(ps),w,op,f'fill="{fill}"')
def poly2(p): return 'M'+'L'.join(f'{x:.1f} {y:.1f}' for x,y in p)+'Z'
def box(yc,u,v,w,h,z,z0=0,top='#0a2558',sw=1.2):
    A=lambda uu,vv,zz: iso(uu,vv,yc,zz)
    face([A(u,v+h,z0),A(u+w,v+h,z0),A(u+w,v+h,z0+z),A(u,v+h,z0+z)],sw,'#071b45')
    face([A(u+w,v,z0),A(u+w,v+h,z0),A(u+w,v+h,z0+z),A(u+w,v,z0+z)],sw,'url(#hb)')
    face([A(u,v,z0+z),A(u+w,v,z0+z),A(u+w,v+h,z0+z),A(u,v+h,z0+z)],sw,top)
def L3(yc,pts,w=1.2,op=1,z=0,d=''):
    pa('M'+'L'.join('%.1f %.1f'%iso(u,v,yc,z) for u,v in pts),w,op,f'stroke-dasharray="{d}"' if d else '')
def pt(yc,u,v,r=2.2,z=0): x,y=iso(u,v,yc,z); ci(x,y,r,0,1,'fill="#fff"')
def itx(yc,u,v,t,s,z=0): 
    x,y=iso(u,v,yc,z)
    a(f'<text transform="matrix({K} {Q} {-K} {Q} {x:.1f} {y:.1f})" font-size="{s}" font-weight="700" fill="#fff" stroke="none" text-anchor="middle">{t}</text>')
Y=[126,257,388,519,650,781]
# axes of the exploded view, behind the plates
ln(cx,46,cx,900,1,.9,'20 5 4 5')
for k in range(5):
    for x in(cx-130,cx+130): ln(x,Y[k]+12,x,Y[k+1]-2,1,.8,'5 5')
def plate(yc):
    T=11
    for i in range(14): # pins
        p=12+i*13.5
        x,y=iso(p,200,yc,-T/2); pa(f'M{x:.1f} {y:.1f}l-5 2.5v8',1.3)
        x,y=iso(200,p,yc,-T/2); pa(f'M{x:.1f} {y:.1f}l5 2.5v8',1.3)
    box(yc,0,0,200,200,T,-T,'#092251',2)
    L3(yc,[(7,7),(193,7),(193,193),(7,193),(7,7)],.8,.8)
    for i in range(1,20): L3(yc,[(i*10,7),(i*10,193)],.5,.16); L3(yc,[(7,i*10),(193,i*10)],.5,.16)
    for u,v in((14,14),(186,14),(186,186),(14,186)):
        x,y=iso(u,v,yc); a(f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="5" ry="2.4" stroke-width="1"/>')
def tr(yc,*r): # circuit traces with pads
    for p in r: L3(yc,p,1,.85); pt(yc,*p[0],1.8); pt(yc,*p[-1],1.8)

for y in Y: plate(y)
def cap(x,y,l,t,an='middle'): tx(x,y,f'{l}  {t}',19,an,700)
def lab(x,y,t,s=17,wt=500):
    w=len(t)*s*.6+10; a(f'<rect x="{x-w/2}" y="{y-s*.62}" width="{w}" height="{s*1.2}" fill="#0a2458" stroke="none"/>'); tx(x,y+s*.36,t,s,'middle',wt)
def el(x,y,rx,ry,w=1.6,x2=F): a(f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="{rx}" ry="{ry}" stroke-width="{w}" {x2}/>')
WH='fill="#dfeeff"'
def mascot(cx0,cy0,k):
    X=lambda v:cx0+(v-50)*k; Yy=lambda v:cy0+(v-52)*k
    for s in(-1,1):
        el(X(50+s*24),Yy(20),9*k,9*k,2); el(X(50+s*24),Yy(21),4.500*k,4.500*k,1)
        el(X(50+s*13),Yy(90),9*k,4.500*k,1.8)
    pa(f'M{X(50):.1f} {Yy(14):.1f}C{X(80):.1f} {Yy(14):.1f} {X(88):.1f} {Yy(40):.1f} {X(88):.1f} {Yy(58):.1f}C{X(88):.1f} {Yy(80):.1f} {X(72):.1f} {Yy(89):.1f} {X(50):.1f} {Yy(89):.1f}C{X(28):.1f} {Yy(89):.1f} {X(12):.1f} {Yy(80):.1f} {X(12):.1f} {Yy(58):.1f}C{X(12):.1f} {Yy(40):.1f} {X(20):.1f} {Yy(14):.1f} {X(50):.1f} {Yy(14):.1f}Z',2.4,1,F)
    pa(f'M{X(48):.1f} {Yy(14):.1f}Q{X(47):.1f} {Yy(5):.1f} {X(55):.1f} {Yy(5):.1f}M{X(51):.1f} {Yy(14):.1f}Q{X(52):.1f} {Yy(9):.1f} {X(59):.1f} {Yy(10):.1f}',2.2)
    for s in(-1,1):
        el(X(50+s*15),Yy(51),6*k,7.500*k,1.6,WH); el(X(50+s*15)+1.500*k,Yy(48),2*k,2.200*k,0,'fill="#071b45"')
        el(X(50+s*26),Yy(63),5*k,3*k,1,'fill="url(#ha)"'); el(X(50+s*40),Yy(68),7.500*k,6.500*k,2)
    pa(f'M{X(44):.1f} {Yy(63):.1f}q{3*k} {4*k} {6*k} 0q{3*k} {4*k} {6*k} 0',2)
# 1 window: mascot, chat, approvals
y=Y[0]
tr(y,[(20,40),(20,120),(40,120)],[(180,40),(180,110),(160,110)],[(100,20),(100,34)],[(60,186),(60,164)],[(140,186),(140,164)])
box(y,40,84,120,78,8); 
for i,(p,q) in enumerate(((52,100),(80,148),(52,120))): L3(y,[(p,100+i*16),(q,100+i*16)],2.2,1,8)
box(y,72,34,56,42,24,0,'#dfeeff')
for u in(90,110): 
    x,z=iso(u,52,y,24); a(f'<ellipse cx="{x:.1f}" cy="{z:.1f}" rx="4" ry="2.6" fill="#071b45" stroke="none"/>')
L3(y,[(94,63),(100,67),(106,63)],1.8,1,24); o[-1]=o[-1].replace('/>',' stroke="#071b45"/>')
# 2 voice: a sound wave
y=Y[1]
tr(y,[(30,40),(80,40),(80,84)],[(30,56),(60,56),(60,84)],[(170,150),(120,150),(120,116)],[(170,166),(100,166),(100,116)],[(120,28),(160,28),(160,84)],[(40,170),(40,116)])
hs=(6,12,22,34,20,40,52,30,44,24,14,28,16,8)
L3(y,[(14,100),(186,100)],1.4)
for i,h in enumerate(hs): box(y,20+i*11.700,90,7,20,h,0,'#dfeeff' if h>36 else '#0a2558',1)
# 3 agents
y=Y[2]
for p in(((56,86),(56,99),(90,99)),((144,86),(144,99),(110,99)),((56,112),(56,99)),((144,112),(144,99))): L3(y,p,1.8)
tr(y,[(14,58),(24,58)],[(176,58),(188,58)],[(14,140),(24,140)],[(176,140),(188,140)],[(56,16),(56,30)],[(144,16),(144,30)],[(56,168),(56,186)],[(144,168),(144,186)])
box(y,90,88,20,22,6,0,'#dfeeff')
for u,v,t in((24,30,'ACP'),(112,30,'CLI'),(24,112,'CC'),(112,112,'API')): box(y,u,v,64,56,14); itx(y,u+32,v+37,t,25,14)
# 4 permissions: rights matrix behind a gate
y=Y[3]
tr(y,[(14,60),(28,60)],[(14,104),(28,104)],[(14,148),(28,148)],[(172,60),(188,60)],[(172,104),(188,104)],[(172,148),(188,148)],[(60,28),(60,40)],[(98,28),(98,40)],[(136,28),(136,40)])
for r in range(5):
    for c in range(7):
        u=34+c*19; v=48+r*22; on=(r*3+c*2)%7 in(0,3)
        if on: box(y,u,v,14,16,8,0,'#dfeeff',.9)
        else: L3(y,[(u,v),(u+14,v),(u+14,v+16),(u,v+16),(u,v)],1)
L3(y,[(28,40),(172,40),(172,164),(28,164),(28,40)],1.4)
# 5 tools
y=Y[4]
L3(y,[(100,14),(100,186)],1.6); 
for v in(57,141): L3(y,[(94,v),(106,v)],1.6); pt(y,100,v)
tr(y,[(30,98),(82,98)],[(118,98),(170,98)])
for u,v,w,t in((18,28,76,'web'),(106,28,76,'desk'),(18,112,76,'term'),(106,112,76,'files')): box(y,u,v,w,58,10); itx(y,u+w/2,v+37,t,24,10)
# 6 core: queue and store
y=Y[5]
for r in range(4): box(y,20,24+r*40,92,30,8,0,'#dfeeff' if r==0 else '#0a2558'); 
for r in range(4):
    for i in range(3): L3(y,[(28+i*28,39+r*40),(48+i*28,39+r*40)],1.6,1,8); 
    if r==0: 
        for q in range(1,4): o[-q]=o[-q].replace('/>',' stroke="#071b45"/>')
for r in range(6):
    for c in range(3): box(y,126+c*20,24+r*26,15,20,4 if (r+c)%3 else 13,0,'#0a2558' if (r+c)%3 else '#dfeeff',.9)
# outputs: Chrome and the desktop
xw,xd=446,634
pa(f'M{xw} 814V908M{xd} 814V908',1.6); arr(xw,914,math.pi/2,10); arr(xd,914,math.pi/2,10)
def screen(x,y0,t):
    re(x-76,y0,152,96,2.2,1,F+' rx="6"'); re(x-68,y0+8,136,80,1); return y0
y0=screen(xw,916,0); re(xw-68,y0+8,136,16,1,1,'fill="url(#ha)"')
for i in range(3): ci(xw-60+i*9,y0+16,2.600,1.2,1,'fill="#071b45"')
for i,w in enumerate((60,84,48)): ln(xw-58,y0+36+i*10,xw-58+w,y0+36+i*10,1.4,.8)
re(xw+34,y0+34,26,34,1.1); 
def ptr(x,y,s=1): pa(f'M{x} {y}l{5*s} {20*s}l{5*s} {-8*s}l{9.500*s} {-2*s}Z',1.6,1,WH)
ptr(xw+8,y0+48,.9)
y0=screen(xd,916,0); re(xd-60,y0+16,58,40,1.4,1,F); re(xd-60,y0+16,58,9,1,1,'fill="url(#ha)"'); re(xd-22,y0+32,76,42,1.4,1,F); re(xd-22,y0+32,76,9,1,1,'fill="url(#ha)"'); re(xd-68,y0+79,136,9,1,1,'fill="url(#hb)"')
el(xd,y0+13,7,6,1.6,WH); ptr(xd+22,y0+50,.9)
for x,t in((xw,'Your Chrome'),(xd,'Your desktop')): pa(f'M{x-14} 1012l-6 14h40l-6 -14',1.6,1,F); tx(x,1052,t,18,'middle',700)
pa(f'M{xw} 856l13 11l-13 11l-13 -11Z',1.8,1,WH); pa(f'M{xd} 856l13 11l-13 11l-13 -11Z',1.8,1,WH); ln(xw+13,867,xd-13,867,1.2,1,'5 4'); lab(cx,867,'your okay',17)
for n,yc in enumerate(Y): bal(n+1,712,yc-24,cx+130,yc)
bal(7,346,900,xw-76,930); bal(8,734,900,xd+76,930); bal(9,362,846,xw-13,867)
# title
tx(56,92,'Tufy',54,'start',700); tx(56,122,'Voice assistant for Linux',19); tx(56,146,'Exploded view of the layers',17,'start',400,.9)
# A mascot
ci(195,335,138,2.2); mascot(195,345,1.9)
dimh(123,267,226,'108 px',17,-7); ln(123,222,123,290,.7,.7,'4 4'); ln(267,222,267,290,.7,.7,'4 4')
ln(195,240,195,450,.8,.7,'16 4 3 4'); ln(72,357,100,357,.8,.7); ln(290,357,318,357,.8,.7)
cap(195,500,'A','Mascot, front')
# B voice path
ci(195,650,138,2.2)
re(181,540,28,42,2,1,F+' rx="14"'); pa('M172 566v4a23 23 0 0 0 46 0v-4M195 593v10',1.8); 
for i in range(4): ln(186,550+i*7,204,550+i*7,1)
arr(195,622,math.pi/2); ln(195,603,195,616,1.4)
for i in range(41):
    h=4+13*abs(math.sin(i*.55))*math.exp(-((i-20)/13)**2); ln(95+i*5,642-h,95+i*5,642+h,1.8)
arr(195,680,math.pi/2); ln(195,660,195,674,1.4)
re(103,682,184,30,1.6,1,F+' rx="15"'); tx(195,703,'"open Jaipur"',17,'middle',700); ln(195,712,195,724,1.4); arr(195,730,math.pi/2); tx(195,752,'to the agent',17,'middle')
cap(195,818,'B','Speech stays local')
# C one tool call
re(56,858,270,36,1.8)
cs=(('who',56,54),('task',110,58),('what',168,58),('where',226,64),('risk',290,36))
for i,(t,x,w) in enumerate(cs):
    if i: ln(x,858,x,894,1.3)
a('<rect x="290" y="858" width="36" height="36" fill="url(#hb)" stroke-width="1.2"/>')
for (t,x,w),l,yy in zip(cs,('agent','id','click, run','app, site','low to critical'),(1014,992,970,948,926)):
    m=x+w/2; 
    if t!='risk': tx(m,882,t,17,'middle',700)
    ln(m,894,m,yy-6,.8,.8)
    if t=='risk': tx(m+18,yy,l,16,'end') if 0 else (a(f'<rect x="{m-150}" y="{yy-15}" width="142" height="20" fill="#0a2458" stroke="none"/>'), tx(m-8,yy,l,16,'end'), ln(m,yy-6,m-5,yy-6,.8,.8))
    else: ln(m,yy-6,m+8,yy-6,.8,.8); tx(m+12,yy,l,16)
tx(308,882,'!',19,'middle',700)
cap(56,1052,'C','What is checked','start')
# D rings
sx,sy=895,214
for r,w in((132,2.4),(125,1),(98,1.4),(92,.8),(64,1.4),(58,.8),(28,1.6)): ci(sx,sy,r,w)
for n,r1,r2 in((48,125,132),(24,92,98),(12,58,64)):
    for i in range(n): t=i*2*math.pi/n; ln(sx+r1*math.cos(t),sy+r1*math.sin(t),sx+r2*math.cos(t),sy+r2*math.sin(t),1)
ln(sx-146,sy,sx+146,sy,.8,.7,'16 4 3 4'); ln(sx,sy-144,sx,sy+144,.8,.7,'16 4 3 4')
for r,t in((111,'computer'),(78,'tools'),(44,'rules'),(0,'agent')): lab(sx,sy-r,t,17,600)
cap(sx,384,'D','Around every agent')
# E one request
ox,oy=762,668
ln(ox,oy,1034,oy,1.6); ln(ox,oy,ox,428,1.6); arr(1034,oy,0,10); arr(ox,428,-math.pi/2,10)
for i in range(1,18): ln(ox+i*15,oy,ox+i*15,oy-(8 if i%3==0 else 4),.8)
for i in range(1,15): ln(ox,oy-i*15,ox+(8 if i%3==0 else 4),oy-i*15,.8)
P=lambda t:(ox+236*t, oy-212*(1-(1-t)**2.1))
pa('M'+'L'.join(f'{P(i/40)[0]:.1f} {P(i/40)[1]:.1f}' for i in range(41)),2.4)
pa('M'+'L'.join(f'{P(i/40)[0]:.1f} {P(i/40)[1]-7:.1f}' for i in range(2,41)),.7,.6,'stroke-dasharray="5 4"')
for t,l,dx,dy in((.04,'1 you speak',18,8),(.18,'2 words',16,10),(.35,'3 agent plans',16,14),(.55,'4 rules check',10,24),(.77,'5 click',-2,28),(1,'6 answer',-4,-14)):
    x,y=P(t); ci(x,y,5,1.8,1,'fill="#071b45"'); ci(x,y,1.6,0,1,'fill="#fff"'); tx(x+dx,y+dy,l,16,'end' if t==1 else 'start',700 if 'rules' in l else 500)
cap(sx,704,'E','Path of one request')
# F decision
fy=742
def bx(x,y,w,h,t,s=16): re(x,y,w,h,1.5,1,F); tx(x+w/2,y+h/2+6,t,s,'middle')
def dia(x,y,w,h,t): pa(f'M{x} {y}L{x+w} {y+h}L{x} {y+2*h}L{x-w} {y+h}Z',1.5,1,F); tx(x,y+h+6,t,16,'middle')
bx(778,fy,112,34,'tool call'); pa(f'M834 {fy+34}V{fy+54}',1.4); arr(834,fy+54,math.pi/2)
dia(834,fy+54,68,27,'denied?'); pa(f'M834 {fy+108}V{fy+134}',1.4); arr(834,fy+134,math.pi/2); tx(844,fy+126,'no',16)
dia(834,fy+134,68,27,'low risk?'); pa(f'M834 {fy+188}V{fy+218}',1.4); arr(834,fy+218,math.pi/2); tx(844,fy+208,'no',16)
bx(778,fy+218,112,34,'ask you')
bx(944,fy+64,86,34,'refuse'); pa(f'M902 {fy+81}H944',1.4); arr(944,fy+81,0); tx(908,fy+73,'yes',16)
bx(944,fy+144,86,34,'run',16); pa(f'M902 {fy+161}H944',1.4); arr(944,fy+161,0); tx(908,fy+153,'yes',16)
pa(f'M890 {fy+235}H987V{fy+178}',1.4); arr(987,fy+178,-math.pi/2); tx(902,fy+227,'okay',16)
cap(sx,1030,'F','Ask me first')
# parts and title block
y0=1080; re(36,y0,W-72,H-36-y0,2.4); ln(720,y0,720,H-36,2)
rows=[('1','Mascot','talk, type, stop'),('2','Voice','Parakeet hears, Kokoro speaks'),('3','Agents','Claude Code, OpenCode, more'),('4','Permissions','allow, ask or deny, and log'),('5','Tools','browser, desktop, shell, files'),('6','Core','task queue, SQLite, secrets'),('7','Your Chrome','extension, your own tabs'),('8','Your desktop','mouse, keys, app controls'),('9','Your okay','before anything risky')]
rh=(H-36-y0)/9
for i,(n,p,d) in enumerate(rows):
    y=y0+i*rh
    if i: ln(36,y,720,y,.9)
    tx(58,y+19,n,18,'middle',700); tx(92,y+19,p,18,'start',700); tx(262,y+19,d,18)
ln(80,y0,80,H-36,1); ln(250,y0,250,H-36,1)
for y in(1142,1194,1246): ln(720,y,W-36,y,1)
tx(736,1121,'Tufy 0.1.0',26,'start',700); tx(736,1175,'Early version, for Linux',19); tx(736,1227,'Open source, MIT',19)
tx(736,1276,'github.com/',19); tx(736,1300,'Jaivansh-777/tufy',22,'start',700)
a('</svg>')
import sys; open(sys.argv[1],'w').write('\n'.join(o))
