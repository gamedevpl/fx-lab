"""Build the forge in background Blender. Optional argument after -- is the editable blend path."""
import json
import math
import struct
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/effects/volcano"
rest = json.loads((OUT / "smith-rest.json").read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
smith = bpy.data.collections.new("Smith")
anvil = bpy.data.collections.new("Anvil")
for collection in (smith, anvil):
    scene.collection.children.link(collection)
current = smith
materials = {}
for key, rgb in dict(cloth=(.10,.075,.05), leather=(.22,.085,.037), skin=(.46,.236,.13),
                     scale=(.15,.135,.11), iron=(.21,.22,.21), horn=(.10,.07,.04),
                     brass=(.42,.25,.075), coal=(.028,.018,.012), ash=(.08,.063,.05),
                     timber=(.19,.10,.043), eye=(.56,.49,.39), billet=(.33,.115,.045), hair=(.075,.050,.035), forearm=(.36,.18,.091)).items():
    mat = bpy.data.materials.new(key)
    mat.diffuse_color = (*rgb,1)
    materials[key] = mat

def blender(v):
    return Vector((v[0], -v[2], v[1]))

def engine(v):
    return (v.x, v.z, -v.y)

def mesh(name, verts, faces, bone, material, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata([blender(v) for v in verts], [], faces)
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(data)
    bm.free()
    for poly in data.polygons:
        poly.use_smooth = smooth
    obj = bpy.data.objects.new(name, data)
    current.objects.link(obj)
    data.materials.append(materials[material])
    obj["joint"] = bone
    return obj

def tube(name, rings, sides, bone, material, folds=0, opening=None):
    verts, faces = [], []
    for j,(cx,y,cz,rx,rz) in enumerate(rings):
        gap = opening[j] if opening else 0
        for i in range(sides+1 if opening else sides):
            a = gap+(2*math.pi-2*gap)*i/sides
            r = 1+folds*(.65*math.cos(9*a+y*3)+.35*math.sin(13*a-y*4))
            verts.append((cx+r*rx*math.cos(a),y,cz+r*rz*math.sin(a)))
    stride = sides + bool(opening)
    for j in range(len(rings)-1):
        for i in range(sides):
            k=j*stride+i
            n=j*stride+(i+1)%stride
            faces.append((k,n,n+stride,k+stride))
    if not opening:
        faces.extend([tuple(reversed(range(sides))),tuple(range(len(verts)-sides,len(verts)))])
    return mesh(name,verts,faces,bone,material)

def spindle(name, a, b, profile, bone, material, sides=14):
    a,b=Vector(a),Vector(b)
    axis=(b-a).normalized()
    side=axis.cross(Vector((0,0,1)) if abs(axis.z)<.92 else Vector((1,0,0))).normalized()
    up=axis.cross(side)
    verts=[]
    for t,r,h in profile:
        for i in range(sides):
            angle=math.tau*i/sides
            verts.append(a.lerp(b,t)+side*(r*math.cos(angle))+up*(h*math.sin(angle)))
    faces=[(j*sides+i,j*sides+(i+1)%sides,(j+1)*sides+(i+1)%sides,(j+1)*sides+i)
           for j in range(len(profile)-1) for i in range(sides)]
    faces.extend([tuple(reversed(range(sides))),tuple(range(len(verts)-sides,len(verts)))])
    return mesh(name,verts,faces,bone,material)

def rod(name,a,b,radius,bone,material,sides=10):
    return spindle(name,a,b,[(0,radius*.82,radius*.82),(.07,radius,radius),(.93,radius,radius),(1,radius*.82,radius*.82)],bone,material,sides)

def box(name,center,half,bone,material,bevel):
    p=Vector(center)
    verts=[p+Vector((i*half[0],j*half[1],k*half[2])) for i in (-1,1) for j in (-1,1) for k in (-1,1)]
    obj=mesh(name,verts,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],bone,material,False)
    mod=obj.modifiers.new("Rounded forged edges","BEVEL")
    mod.width=bevel
    mod.segments=3
    return obj

tube("Linen shirt",[(0,.91,0,.19,.235),(-.012,1.06,0,.18,.22),(.01,1.103,.006,.196,.231),
    (.008,1.144,0,.179,.223),(.018,1.183,.006,.194,.234),(.009,1.207,0,.183,.239),
    (.017,1.27,0,.194,.255),(.039,1.39,0,.214,.292),(.04,1.45,0,.221,.314),
    (.04,1.50,0,.194,.288),(.055,1.53,0,.172,.252),(.065,1.58,0,.106,.12)],32,"chest","cloth",.044)
tube("Split skirt of coat",[(0,.73,0,.188,.236),(0,.80,0,.214,.253),(0,.91,0,.19,.25),(0,1.03,0,.17,.22)],32,"pelvis","cloth",.07,[.91,.73,.60,.49])
tube("Hide belt",[(.012,.937,0,.204,.259),(.012,.948,0,.212,.263),(.012,1.016,0,.20,.247)],32,"pelvis","leather")
box("Hammered belt clasp",(.218,.973,0),(.016,.036,.048),"pelvis","brass",.009)
# A separate front panel, hanging from shoulder straps, with a folded lower hem.
def apron_panel(name, joint, rows):
    verts=[]
    # Folded oxide-dark leather. The bib wraps around the breast rather than
    # crossing the shirt as a flat chord. Stitching follows the rolled edge.
    def surface(y,w,x,t):
        u=1-t*t
        twist=math.sin(y*12+3*t)*.007
        return Vector((x-.073*t*t+u*(.009*math.cos(10*t+4*y)+.005*math.sin(21*t-7*y))+twist,
                       y+.008*math.cos(t*4)*(1.45-y)+max(0,.82-y)*(.43*t+.32*t*t),t*w))
    for y,width,x in rows:
        for i in range(25):
            verts.append(surface(y,width,x,i/12-1))
    panel=mesh(name,verts,[(i,i+1,i+26,i+25) for j in range(len(rows)-1) for i in range(j*25,j*25+24)],joint,"leather")
    edge=panel.modifiers.new("Cut hide edge","SOLIDIFY")
    edge.thickness=.008
    for sign in (-1,1):
        for start,end in zip(rows,rows[1:]):
            a,b=(surface(*row,sign*.976) for row in (start,end))
            rod(name+" rolled hem",a,b,.0055,joint,"leather",6)
            a,b=(surface(*row,sign*.91)+Vector((.003,0,0)) for row in (start,end))
            count=max(1,round((b-a).length/.019))
            for j in range(count):
                rod(name+" whip stitch",a.lerp(b,j/count),a.lerp(b,(j+.51)/count),.0014,joint,"horn",5)
apron_panel("Scorched leather bib","chest",[(.978,.196,.243),(1.11,.196,.248),(1.25,.182,.264),
            (1.36,.157,.298),(1.427,.144,.304),(1.448,.135,.299)])
apron_panel("Hanging apron","pelvis",[(.48,.21,.289),(.515,.218,.288),(.55,.22,.295),(.63,.227,.303),
            (.71,.229,.292),(.81,.228,.282),(.855,.221,.261),(.94,.198,.255),(.972,.19,.245)])
for sign in (-1,1):
    path=[(.262,1.399,sign*.113),(.247,1.468,sign*.133),(.17,1.535,sign*.153),
          (.085,1.569,sign*.161),(-.038,1.548,sign*.162)]
    for a,b in zip(path,path[1:]):
        spindle("Over shoulder harness",a,b,[(0,.013,.027),(1,.013,.027)],"chest","leather",10)
    box("Strap keeper",(.255,1.463,sign*.136),(.012,.009,.031),"chest","brass",.004)
    for j in range(2):
        rod("Apron stud",(.24,1.41-.05*j,.105*sign),(.273,1.41-.05*j,.105*sign),
            .008,"chest","brass",9)

def sleeve(key,a,b,profile,rad):
    axis=(b-a).normalized()
    side=axis.cross(Vector((0,0,1))).normalized()
    up=axis.cross(side)
    verts=[]
    n=26
    for t,r,h in profile:
        for i in range(n):
            angle=math.tau*i/n
            bias=math.sin(2*angle+3*t)*.021
            tuck=.043*math.sin(7*angle+6*t)+.06*math.cos(4*angle-9*t)
            crease=math.exp(-((t-.38+bias)/.07)**2)*.11
            base=a.lerp(b,t+bias)
            verts.append(base+(side*(r*math.cos(angle))+up*(h*math.sin(angle)))*rad*(1+tuck-crease))
    faces=[(j*n+i,j*n+(i+1)%n,(j+1)*n+(i+1)%n,(j+1)*n+i)
           for j in range(len(profile)-1) for i in range(n)]
    faces.extend([tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))])
    mesh("Pleated sleeve",verts,faces,key,"cloth")
for side in ("left","right"):
    for which,mat,rad in [("Arm","cloth",.112),("Forearm","leather",.085),("Thigh","cloth",.139),("Shin","leather",.099)]:
        key=side+which
        a,b=map(Vector,rest[key])
        profile=[(-.07,.66,.72),(.09,1,1.03),(.30,1.08,1),(.66,.87,.9),(.92,.70,.70),(1.08,.53,.54)]
        if which=="Arm":
            profile=[(-.19,.51,.47),(-.06,.87,.91),(.05,1.01,1.04),(.16,1.09,1.07),
                     (.23,1.06,1.12),(.32,1.13,1.08),(.377,1.04,1.09),(.425,1.12,1.12),
                     (.49,.94,.97),(.52,1.11,1.09),(.56,1.04,.98),(.6,.91,.94),
                     (.64,.83,.80),(.71,1.04,.98),(.77,.94,.88),(.85,1.01,.92),(.89,.81,.76),(1.03,.62,.62)]
        if which=="Arm":
            sleeve(key,a,b,profile,rad)
        elif side=="right" and which=="Forearm":
            # A rolled working sleeve leaves the hammer arm free. Asymmetric
            # flexor and extensor volumes taper separately toward the wrist.
            spindle(key,a,b,[(-.13,.061,.067),(.10,.076,.084),(.23,.095,.086),(.34,.094,.079),
                    (.49,.082,.071),(.69,.067,.057),(.83,.054,.049),(1.05,.044,.042)],key,"forearm",18)
        else:
            spindle(key,a,b,[(t,rad*r,rad*h) for t,r,h in profile],key,mat)
        if which=="Arm":
            for t,rr in ((.63,1.01),(.77,1.03),(.87,.98)):
                spindle("Gathered cuff",a.lerp(b,t),a.lerp(b,t+.056),
                        [(0,.90*rad*rr,.88*rad*rr),(.48,rad*rr,rad*rr),(1,.95*rad*rr,.91*rad*rr)],
                        key,"cloth",18)
        if which in ("Forearm","Shin"):
            for t in ((.82,) if side=="right" and which=="Forearm" else (.16,.64)):
                aa=a.lerp(b,t)
                rr=rad*(1.09-.29*t)
                rod("Leather wrap",aa,aa+(b-a)*.084,rr,key,"leather")
    foot=side+"Foot"
    x,y,z=rest[foot][0]
    box("Welted boot sole",(x+.071,.029,z),(.165,.029,.084),foot,"coal",.023)
    spindle("Boot upper",(x-.07,.095,z),(x+.215,.078,z),[(0,.043,.058),(.20,.091,.087),(.55,.081,.082),(.9,.048,.077),(1,.032,.05)],foot,"leather")

# Diagonal sling and a punch wallet give the silhouette a visible working side.
def strap(name, path, width, bone):
    verts=[]
    for x,y,z in path:
        verts.extend([(x,y-width*.32,z-width*.50),(x,y+width*.32,z+width*.50)])
    mesh(name,verts,[(i,i+1,i+3,i+2) for i in range(0,len(verts)-2,2)],bone,"leather")
strap("Heat guard sling",[(.097,1.561,-.205),(.244,1.465,-.135),(.307,1.38,-.070),
                          (.305,1.285,.015),(.286,1.21,.084),(.245,1.10,.164),(.178,1.01,.22)],.079,"chest")
for dy in (-.03,.03):
    box("Buckle bar",(.318,1.306+dy,-.004),(.007,.005,.044),"chest","brass",.003)
for z in (-.044,.036):
    box("Buckle shank",(.318,1.306,z),(.007,.030,.005),"chest","brass",.003)
rod("Buckle prong",(.322,1.334,-.004),(.325,1.289,-.004),.004,"chest","brass",7)
box("Punch wallet",(-.018,.90,.259),(.088,.103,.057),"pelvis","leather",.018)
for i in range(3):
    x=-.077+i*.046
    rod("Drift punch",(x,.90,.27),(x-.013,1.055+.029*math.cos(2*i),.277),.014,"pelvis","scale",8)
tube("Neck",[(.061,1.46,0,.088,.087),(.064,1.54,0,.103,.096),(.068,1.61,0,.087,.090),(.077,1.658,0,.075,.078)],24,"head","skin")
tube("Raised collar",[(.056,1.491,0,.162,.188),(.055,1.539,0,.152,.160),
      (.060,1.55,0,.141,.161),(.058,1.576,0,.135,.141),(.057,1.601,0,.124,.139),
      (.057,1.61,0,.123,.123)],28,"chest","leather",.055,[.34,.4,.45,.53,.67,.77])
# Realistic head from the Blender Studio CC0 Human Base Meshes supplied by this repository.
with bpy.data.libraries.load(str(ROOT/"tools/cc0-human-parts.blend")) as (source,dest):
    dest.objects=[n for n in source.objects if n.startswith("GEO-head_animation_realistic")]
heads={o.name:o for o in dest.objects}
head=heads["GEO-head_animation_realistic"]
for source in heads.values(): scene.collection.objects.link(source)
bpy.context.view_layer.update()
for name,source in heads.items():
    transform=head.matrix_world.inverted() @ source.matrix_world
    coords=[transform@v.co for v in source.data.vertices]
    faces=[list(f.vertices) for f in source.data.polygons if all(coords[i].y>.153 for i in f.vertices)]
    points=[(.04+p.z,1.39+p.y*1.22,-p.x*1.14) for p in coords]
    obj=mesh("Face" if source==head else "Eye",points,faces,"head","skin" if source==head else "eye")
    if source==head:
        face_surface=BVHTree.FromPolygons(points,faces)
    mod=obj.modifiers.new("Game silhouette","DECIMATE")
    mod.ratio=.81
for source in heads.values(): bpy.data.objects.remove(source,do_unlink=True)

# Fit the facial hair to the actual cheek and brow surfaces in bind space.
def face_x(y,z):
    p,_,_,_=face_surface.ray_cast((.4,y,z),(-1,0,0))
    return p.x if p is not None else .116

for sign in [-1,1]:
    brow=[(1.789,.013),(1.796,.037),(1.789,.064),(1.781,.078)]
    for (y,z),(ey,ez) in zip(brow,brow[1:]):
        spindle("Brow",(face_x(y,sign*z)+.002,y,sign*z),(face_x(ey,sign*ez)+.002,ey,sign*ez),
                [(0,.004,.005),(.36,.007,.008),(1,.004,.004)],"head","hair",8)

beard=[]
columns=19
for row in range(5):
    v=row/4
    for i in range(columns):
        u=2*i/(columns-1)-1
        z=.084*u*(.83+.17*v)
        top=1.647+.062*abs(u)**1.4
        bottom=1.53+.10*abs(u)**1.65+.005*math.sin(5.4*i)
        y=bottom+(top-bottom)*v
        x=face_x(max(y,1.61),z)+.004+.033*(1-v)+.003*math.cos(3.1*i+v)
        beard.append((x,y,z))
mesh("Short forge beard",beard,[(i,i+1,i+columns+1,i+columns) for row in range(4)
     for i in range(row*columns,row*columns+columns-1)],"head","hair")
# Pointed, irregular beard locks, moustache, sideburns and loose temple curls.
for i in range(-7,8):
    z=.011*i
    y=1.64+.052*abs(i/7)**1.6
    end_y=1.505+.106*abs(i/7)**1.53+.009*math.cos(4*i)
    spindle("Forked beard",(face_x(y,z),y,z),(.189-.064*abs(i/7)**1.8,end_y,z*.68),
            [(0,.012,.014),(.25,.023,.017),(.67,.018,.012),(1,.003,.003)],"head","hair",8)
for side in (-1,1):
    spindle("Moustache",(face_x(1.69,0),1.69,0),(face_x(1.65,.052*side)+.013,1.65,.052*side),
            [(0,.009,.009),(.47,.012,.016),(1,.006,.008)],"head","hair",10)
    for i in range(4):
        spindle("Temple curl",(.058+i*.013,1.835-i*.009,side*.102),
                (.041+i*.018,1.692+.016*math.sin(i*3.2),side*.085),
                [(0,.012,.012),(.38,.022,.021),(.73,.019,.016),(1,.005,.006)],"head","hair",9)
# Forge tender: tied-back hair, lifted smoked eye shield and a heat guard
# over the tong shoulder. Keep the hammer shoulder free and the face exposed.
tube("Swept hair",[(.012,1.76,0,.112,.118),(.021,1.82,0,.140,.136),(.019,1.889,0,.123,.119),(.006,1.934,0,.077,.080),(-.012,1.949,0,.016,.024)],28,"head","hair",.065,[1.78,1.16,.60,.21,.01])
spindle("Bound braid",(-.078,1.84,0),(-.201,1.646,-.057),
        [(0,.05,.058),(.30,.055,.057),(.55,.039,.037),(.8,.031,.033),(1,.013,.018)],"head","hair")
rod("Braid ferrule",(-.166,1.708,-.037),(-.177,1.688,-.043),.038,"head","brass")
tube("Goggle strap",[(.024,1.81,0,.140,.136),(.024,1.832,0,.142,.136)],24,"head","leather")
for side in [-1,1]:
    inner=(.163,1.823,.009*side); outer=(.126,1.836,.094*side)
    spindle("Lifted smoke lens",inner,outer,[(0,.018,.021),(.23,.028,.034),(.7,.027,.035),(1,.015,.022)],"head","coal",12)
    # Round brass rims and temple pins follow the curve of the forehead.
    path=[]
    for i in range(17):
        angle=i*math.tau/16
        path.append((.17-.016*math.cos(angle),1.83+.032*math.sin(angle),
                     side*(.052+.041*math.cos(angle))))
    for a,b in zip(path,path[1:]):
        rod("Copper lens rim",a,b,.0045,"head","brass",6)
    rod("Hinge pin",(.119,1.819,.10*side),(.132,1.847,.101*side),.006,"head","brass",7)
rod("Lens bridge",(.174,1.83,-.016),(.174,1.83,.016),.005,"head","brass",8)
tube("Turned collar",[(.029,1.487,0,.159,.178),(.049,1.542,0,.133,.141),(.052,1.594,0,.109,.111)],24,"chest","leather",.034,[.58,.72,.95])
# Overlapping hammered leaves wrap around one shoulder rather than the neck.
for row in range(3):
    verts=[]
    for j in range(3):
        v=j/2
        for i in range(11):
            a=-1.24+2.60*i/10
            reach=.204+.034*row+.035*v
            verts.append((.044+reach*math.sin(a),
                          1.61-.054*row-.061*v-.075*(math.sin(a)**2),
                          -.182-(.134+.036*row+.047*v)*math.cos(a)))
    for i in range(10):
        rod("Rolled bronze edge",verts[22+i],verts[23+i],.005,"chest","brass",6)
    for i in (1,5,9):
        x,y,z=verts[i+11]
        rod("Guard rivet",(x,y-.006,z),(x,y+.006,z-.009),.008,"chest","brass",7)
    mesh("Heat guard leaf",verts,[(j*11+i,j*11+i+1,j*11+i+12,j*11+i+11) for j in range(2) for i in range(10)],"chest","scale")
for a in (-.81,.16,.91):
    x=.044+.20*math.sin(a); z=-.178-.12*math.cos(a)
    rod("Heat guard attachment",(x,1.406-.06*math.sin(a)**2,z),(x,1.415-.06*math.sin(a)**2,z-.009),.010,"chest","brass",8)
for bone in ("hammer","tongs"):
    w=Vector(rest[bone][0])
    spindle("Glove palm",w-Vector((.056,0,0)),w+Vector((.075,0,0)),[(0,.044,.043),(.32,.058,.063),(.72,.055,.06),(1,.04,.038)],bone,"leather")
    for j in range(4):
        z=(j-1.5)*.021
        knuckle=w+Vector((.073-.002*j,.009,z*1.23))
        curl=w+Vector((.069-.002*j,-.045+.002*j,z*1.20))
        rod("Finger seam",w+Vector((.021,.048,z)),knuckle,.014,bone,"leather",8)
        spindle("Curled glove finger",knuckle,curl,[(0,.014,.014),(.34,.016,.014),
                (.54,.013,.012),(.8,.015,.013),(1,.013,.012)],bone,"leather",9)
        rod("Folded fingertip",curl,w+Vector((.038,-.038,z)),.012,bone,"leather",8)
    inward=-1 if bone=="hammer" else 1
    spindle("Glove thumb",w+Vector((-.006,.015,inward*.041)),w+Vector((.040,-.017,inward*.032)),
            [(0,.019,.021),(.39,.020,.023),(1,.013,.014)],bone,"leather",10)
w=Vector(rest["hammer"][0])
rod("Ashwood handle",w-Vector((.13,0,0)),w+Vector((.566,0,0)),.025,"hammer","horn")
spindle("Offset forge hammer",w+Vector((.53,-.075,0)),w+Vector((.455,.181,0)),
        [(0,.091,.077),(.15,.089,.078),(.39,.073,.064),(.66,.061,.061),(1,.021,.073)],"hammer","iron",8)
rod("Haft binding",w+Vector((.32,0,0)),w+Vector((.43,0,0)),.033,"hammer","leather")
box("Hammer wedge",w+Vector((.488,.087,0)),(.009,.007,.063),"hammer","brass",.002)
box("Polished striking face",w+Vector((.53,-.075,0)),(.073,.010,.065),"hammer","scale",.007)
w=Vector(rest["tongs"][0])
for sign in [-1,1]:
    points=[w+Vector((x,y,sign*z)) for x,y,z in [(-.08,0,.028),(.135,0,.007),(.24,-.02,-.046),(.281,-.04,-.031),(.317,-.04,-.035)]]
    for a,b in zip(points,points[1:]): rod("Forging tongs",a,b,.012,"tongs","iron",8)
# The tongs turn a 24 mm blank on the table. The forward end sits under the hammer.
# Rounded cross sections give the working end enough vertices for upsetting.
rings=[]
for j in range(21):
    t=j/20
    taper=.88 if j in (0,20) else 1.
    for x,y in [(-.026,.012),(.026,.012),(.032,.007),(.032,-.007),(.026,-.012),
                (-.026,-.012),(-.032,-.007),(-.032,.007)]:
        rings.append(w+Vector((.31+x*taper*(1+.035*math.sin(7*j)), -.04+y*taper,-.034+.190*t)))
mesh("Workpiece",rings,[(j*8+i,j*8+(i+1)%8,(j+1)*8+(i+1)%8,(j+1)*8+i)
    for j in range(20) for i in range(8)]+[tuple(range(8)),tuple(range(160,168))],"tongs","billet",False)
rod("Tong pivot",w+Vector((.134,-.016,0)),w+Vector((.134,.016,0)),.019,"tongs","brass",12)
# Face, waist, tapered horn and heel are a continuous forged section.
current=anvil
tube("Charred stump",[(0,-.008,0,.39,.45),(0,.08,0,.389,.434),(0,.36,0,.356,.41),(0,.39,0,.34,.40)],36,"","timber",.029)
# Open, bevelled iron straps wrap outside the largest ridges of the wood.
# A capped cylinder would cut through the timber with a flat iron disc.
for y,rx,rz in ((.075,.410,.457),(.300,.384,.437)):
    vertices=[]; sides=48
    for dy,inset in ((0,-.004),(.006,0),(.032,0),(.038,-.004),(.037,-.015),(.001,-.015)):
        for i in range(sides):
            a=math.tau*i/sides
            vertices.append(((rx+inset)*math.cos(a),y+dy,(rz+inset)*math.sin(a)))
    faces=[(j*sides+i,j*sides+(i+1)%sides,((j+1)%6)*sides+(i+1)%sides,((j+1)%6)*sides+i)
           for j in range(6) for i in range(sides)]
    mesh("Hoop with rolled edge",vertices,faces,"","scale")
    for i in range(7):
        a=math.tau*i/7+y
        c=Vector((rx*math.cos(a),y+.019,rz*math.sin(a)))
        spindle("Hoop rivet",c,c+Vector((.010*math.cos(a),0,.010*math.sin(a))),
                [(0,.010,.010),(.32,.012,.012),(1,.006,.006)],"","scale",8)
stump_parts=set(anvil.objects)
box("Anvil foot",(0,.413,0),(.32,.049,.374),"","iron",.034)
tube("Forged waist",[(0,.411,0,.335,.366),(0,.467,0,.32,.351),(0,.526,0,.202,.263),(0,.605,0,.151,.209),(0,.702,0,.177,.239),(0,.789,0,.26,.324)],28,"","iron")
for x in (-.263,.263):
    for z in (-.30,.30):
        rod("Anchor bolt",(x,.45,z),(x,.482,z),.026,"","scale",6)
stations=[(-1.07,.009,.776,.795),(-1.005,.028,.756,.806),(-.84,.091,.718,.839),(-.64,.154,.694,.867),(-.42,.217,.685,.890),(-.335,.235,.703,.895),(-.31,.284,.710,.916),(-.30,.287,.714,.922),(-.19,.323,.724,.922),(.26,.32,.718,.922),(.555,.288,.759,.922),(.61,.271,.777,.913)]
# Hand-forged edge, keeping the central striking plane flat.
for j in range(1,18):
    t=j/18
    stations.append((-.19+.45*t,.323-.003*t-.004*max(0,math.cos(j*2.7))**4,.724-.006*t,.922))
stations.sort()
verts=[]
for z,hw,lo,hi in stations:
    chamfer=min(hw*.18,.018)
    if z<-.32:
        # Rounded horn narrows to a slightly raised point beneath the step.
        center=(lo+hi)*.5
        for i in range(8):
            a=math.pi*(.625-i*.25)
            verts.append((hw*math.cos(a),center+(hi-lo)*.5*math.sin(a),z))
        continue
    verts.extend([(x,y,z) for x,y in [(-hw+chamfer,hi),(hw-chamfer,hi),(hw,hi-.01),(hw,lo+.018),(hw-chamfer,lo),(-hw+chamfer,lo),(-hw,lo+.018),(-hw,hi-.01)]])
faces=[(j*8+i,j*8+(i+1)%8,(j+1)*8+(i+1)%8,(j+1)*8+i) for j in range(len(stations)-1) for i in range(8)]
faces += [tuple(range(8)),tuple(range(len(verts)-8,len(verts)))]
face=mesh("Polished table and tapered horn",verts,faces,"","iron",False)

# Turn the iron across the stump so the horn reads in the smith's three-quarter shot.
iron_yaw=-.69
c,s=math.cos(iron_yaw),math.sin(iron_yaw)
for part in anvil.objects:
    if part in stump_parts: continue
    for v in part.data.vertices:
        x,y,z=engine(v.co)
        v.co=blender((c*x+s*z,y,-s*x+c*z))
    part.data.update()

# Real armature for the editable file. WebGL applies the same rest transforms from the palette.
arm=bpy.data.armatures.new("Forge skeleton")
rig=bpy.data.objects.new("Forge skeleton",arm)
smith.objects.link(rig)
bpy.context.view_layer.objects.active=rig
bpy.ops.object.mode_set(mode="EDIT")
parents=["","pelvis","chest","chest","rightArm","rightForearm","chest","leftArm","leftForearm","pelvis","rightThigh","rightShin","pelvis","leftThigh","leftShin"]
for (name,(a,b)),parent in zip(rest.items(),parents):
    bone=arm.edit_bones.new(name); bone.head=blender(a); bone.tail=blender(b)
    if parent: bone.parent=arm.edit_bones[parent]
bpy.ops.object.mode_set(mode="OBJECT")
def ramp(start,end,value):
    t=max(0.,min(1.,(value-start)/(end-start)))
    return t*t*(3-2*t)

def secondary_weight(obj,point):
    primary=obj["joint"]
    x,y,z=point
    side="right" if z>0 else "left"
    if primary.endswith(("Arm","Forearm","Thigh","Shin")):
        a,b=map(Vector,rest[primary])
        axis=b-a
        t=(Vector(point)-a).dot(axis)/axis.length_squared
        side="right" if primary.startswith("right") else "left"
        adjacent={"Arm":("chest",side+"Forearm"),"Forearm":(side+"Arm","hammer" if side=="right" else "tongs"),
                  "Thigh":("pelvis",side+"Shin"),"Shin":(side+"Thigh",side+"Foot")}
        proximal,distal=adjacent[primary[len(side):]]
        if t<.5:
            return proximal,1-ramp(-.31,.34,t)
        return distal,ramp(.67,1.28,t)
    if primary=="chest":
        if y<1.17:
            return "pelvis",1-ramp(.96,1.17,y)
        axilla=ramp(.15,.32,abs(z))*ramp(1.22,1.47,y)
        return side+"Arm",.74*axilla
    if obj.name.startswith(("Hanging apron","Split skirt")):
        return side+"Thigh",.45*(1-ramp(.50,.94,y))*ramp(.01,.17,abs(z))
    if obj.name=="Neck":
        return "chest",1-ramp(1.49,1.66,y)
    return primary,0.

for obj in smith.objects:
    if obj.type!="MESH": continue
    primary=obj["joint"]
    groups={primary:obj.vertex_groups.new(name=primary)}
    for vertex in obj.data.vertices:
        other,weight=secondary_weight(obj,engine(vertex.co))
        groups[primary].add([vertex.index],1-weight,"REPLACE")
        if weight>0:
            if other not in groups: groups[other]=obj.vertex_groups.new(name=other)
            groups[other].add([vertex.index],weight,"REPLACE")
    obj.parent=rig
    mod=obj.modifiers.new("Forge skeleton","ARMATURE");mod.object=rig

def serialize(collection):
    rows=[]; indices=[]; unique={}
    deps=bpy.context.evaluated_depsgraph_get()
    for obj in collection.objects:
        if obj.type!="MESH": continue
        ev=obj.evaluated_get(deps)
        m=ev.to_mesh(); m.calc_loop_triangles()
        bone=list(rest).index(obj["joint"]) if obj["joint"] else 0
        weights=[]
        for vertex in m.vertices:
            influences=[(list(rest).index(obj.vertex_groups[g.group].name),g.weight)
                        for g in vertex.groups if g.weight>.0001]
            influences.sort(key=lambda pair:pair[1],reverse=True)
            if len(influences)>1:
                (first,a),(second,b)=influences[:2]
                weights.append((first,second,round(255*b/(a+b))))
            else:
                first=influences[0][0] if influences else bone
                weights.append((first,first,0))
        material=obj.data.materials[0].name
        for tri in m.loop_triangles:
            poly=m.polygons[tri.polygon_index]
            if collection==smith:
                mat={"cloth":0,"leather":2,"skin":4,"horn":5,"iron":6,"scale":7,"brass":8,"coal":1,"eye":9,"billet":10,"hair":11,"forearm":12}[material]
            else:
                mat=1 if obj==face and poly.normal.z>.97 else (2 if material=="timber" else 3 if material=="scale" else 0)
            for loop in tri.loops:
                v=m.vertices[m.loops[loop].vertex_index]
                pos=engine(v.co); normal=engine(m.corner_normals[loop].vector)
                row=struct.pack("<6hBBBB",*(round(x*8192) for x in pos),*(round(max(-1,min(1,x))*32767) for x in normal),mat,*weights[v.index])
                if row not in unique:
                    unique[row]=len(rows); rows.append(row)
                indices.append(unique[row])
        ev.to_mesh_clear()
    assert len(rows)<65536
    print(collection.name,len(rows),"vertices",len(indices)//3,"triangles")
    return struct.pack("<II",len(rows),len(indices))+b"".join(rows)+struct.pack("<%dH"%len(indices),*indices)

(OUT/"forge-mesh.bin").write_bytes(b"FRG2"+serialize(smith)+serialize(anvil))
if "--" in sys.argv:
    path=Path(sys.argv[sys.argv.index("--")+1])
    path.parent.mkdir(parents=True,exist_ok=True)
    anvil_offset=blender((1.04,0,0))
    for obj in anvil.objects: obj.location+=anvil_offset
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(path),compress=True)
