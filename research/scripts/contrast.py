def lum(h):
    h=h.lstrip('#'); r,g,b=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    f=lambda c: c/12.92 if c<=0.03928 else ((c+0.055)/1.055)**2.4
    return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b)
def cr(a,b):
    la,lb=lum(a),lum(b); 
    if la<lb: la,lb=lb,la
    return (la+0.05)/(lb+0.05)
P={"paper":"#FBF6EE","card":"#FFFFFF","sand":"#F1E7D6","ink":"#2A211B","ink2":"#5E5148","clay":"#B2432A","clayDark":"#8F3320","pine":"#2F5A4D","pineTint":"#DCE8E1","marigold":"#F2B84B","plum":"#5A3B58","line":"#E3D6C2","dusk":"#241A22","moss":"#4F6B3A"}
pairs=[("ink","paper"),("ink","card"),("ink","sand"),("ink2","paper"),("ink2","sand"),("ink2","card"),("paper","clay"),("card","clay"),("clay","paper"),("clay","card"),("paper","clayDark"),("paper","pine"),("pine","paper"),("pine","pineTint"),("ink","marigold"),("ink","pineTint"),("paper","plum"),("plum","paper"),("paper","dusk"),("marigold","dusk"),("clayDark","sand"),("pine","sand"),("line","paper"),("clay","sand")]
for a,b in pairs: print(f"{a:9s} on {b:9s} {P[a]} / {P[b]}  {cr(P[a],P[b]):.2f}")
