// TOYBOX GEN — neon-mandala (endless zoom into neon rings, SHADERTOY single-pass)
//
// A rainbow-glowing web of rings and spokes that zooms forever into its own
// centre, like flying down a lit-up mandala.
//
// === LICENSE / PROVENANCE ===
// Port of "CC0: Quick hack on the train" by mrange (Mårten Rånge), Shadertoy
// mtjyz1 (https://www.shadertoy.com/view/mtjyz1, 08-Aug-2023). The author's
// own header, kept verbatim below, dedicates it to the public domain (CC0).
// It labels two borrowed helpers itself:
//   * segment() — Inigo Quilez, labelled MIT by the author.
//   * mod1()    — Mercury's hg_sdf, dual-licensed "MIT OR CC-BY-NC-4.0"; we use
//                 it under the MIT option: "Copyright (c) 2011-2021 Mercury
//                 Demogroup", with the MIT terms below.
//
// What TOYBOX changed: TIME runs at the `speed` fader; the number of spokes
// (10 in the original) is the `petals` fader, so `angle`/`rot` are no longer
// compile-time constants.
//
// Manifest: shadertoy:true, input:none (GEN). Params:
//   speed  — zoom + colour cycling rate (1 = the original pace)
//   petals — how many spokes the mandala has
//
// ---- MIT terms (for the MIT-licensed helpers named above) ----
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright
// notice and this permission notice shall be included in all copies or
// substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
// THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
// FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
// THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// CC0: Quick hack on the train
// Travelling on the train I tried to recreate some twitter art
// Unoptimized, hackish and so on but good enough for the train

// The tweet inspiring me: https://twitter.com/SnowEsamosc/status/1688731167451947008

const float zoom = log2(1.8);


#define TIME        (iTime*speed)
#define RESOLUTION  iResolution
#define PI          3.141592654
#define TAU         (2.0*PI)
#define ROT(a)      mat2(cos(a), sin(a), -sin(a), cos(a))

// License: MIT, author: Inigo Quilez, found: https://iquilezles.org/www/articles/distfunctions2d/distfunctions2d.htm
float segment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p-a, ba = b-a;
    float h = clamp( dot(pa,ba)/dot(ba,ba), 0.0, 1.0 );
    return length( pa - ba*h );
}

// License: MIT OR CC-BY-NC-4.0, author: mercury, found: https://mercury.sexy/hg_sdf/
float mod1(inout float p, float size) {
  float halfsize = size*0.5;
  float c = floor((p + halfsize)/size);
  p = mod(p + halfsize, size) - halfsize;
  return c;
}

float circle(vec2 p, float r) {
  return length(p) - r;
}


vec2 toPolar(vec2 p) {
  return vec2(length(p), atan(p.y, p.x));
}

vec2 toRect(vec2 p) {
  return vec2(p.x*cos(p.y), p.x*sin(p.y));
}

#define REV(x)      exp2((x)*zoom)
#define FWD(x)      (log2(x)/zoom)

vec3 effect(vec2 op, vec2 opp) {
  float aa = 4.0/RESOLUTION.y;
  float angle = TAU/floor(petals+0.5);
  mat2 rot = ROT(0.5*angle);
  vec3 col = vec3(0.0);
  
  op *= ROT(0.125*TIME);
  float od = 1E4;
  
  for (int j = 0; j < 2; ++j){
    float tm = TIME+float(j)*0.5;
    float ctm = floor(tm);
    float ftm = fract(tm);
    float z = REV(ftm);
    vec2 p = op;
    p /= z;
  
    float d = 1E4;
    float n = floor(FWD(length(p)));
    float r0 = REV(n);
    float r1 = REV(n+1.0);
    
    for (int i = 0; i < 2; ++i) {
      vec2 pp = toPolar(p);
      mod1(pp.y, angle);
      vec2 rp = toRect(pp);
      
      float d0 = circle(rp, r0);
      float d1 = circle(rp, r1);
      float d2 = segment(rp, rot*vec2(r0, 0.0), vec2(r1, 0.0));
      float d3 = segment(rp, transpose(rot)*vec2(r0, 0.0), vec2(r1, 0.0));
      d0 = abs(d0);
      d1 = abs(d1);
      d = min(d, d0);
      d = min(d, d1);
      d = min(d, d2);
      d = min(d, d3);
      float gd = d*z;
      vec3 gcol = (1.0+cos(0.5*vec3(0.0, 1.0, 2.0)+op.x*op.y+op.x+TIME+1.6*float(i+j)));
      col += gcol*0.02/(gd+0.0001);
      p *= rot;
    }
    d *= z;
    od = min(od, d);
  }
  od -= aa*0.66;
  col = min(col, 1.0);
  col = mix(col, vec3(0.5), smoothstep(0.0, -aa, od));
  col = 1.0-col;
  col *= smoothstep(0.025, 0.25, length(op));
  col += ((1.0+cos(vec3(0.0, 1.0, 2.0)+TIME))*0.05/(dot(op, op)+0.075));
  col *= smoothstep(1.5, 0.5, length(opp));
  col = sqrt(col);
  return col;  
}

void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
  vec2 q = fragCoord/RESOLUTION.xy;
  vec2 p = -1. + 2. * q;
  vec2 pp = p;
  p.x *= RESOLUTION.x/RESOLUTION.y;
  vec3 col = effect(p, pp);
  fragColor = vec4(col, 1.0);
}
