import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateDrawingStroke, scaleDrawingShape, scaleDrawingStroke } from "../modules/drawing-tools/v9-drawing-tools.js";

test("drawing data rejects malformed coordinates and oversized strokes",()=>{
 assert.equal(validateDrawingStroke({points:[{x:0,y:NaN}]}),null);
 assert.equal(validateDrawingStroke({points:Array.from({length:100001},()=>({x:0,y:0}))}),null);
});

test("unknown or malformed saved shapes safely fall back to their freehand points",()=>{
 const stroke=validateDrawingStroke({points:[{x:1,y:2},{x:3,y:4}],shape:{type:"arrow",a:{x:0,y:0},b:{x:1,y:1},k:Infinity,n:{x:0,y:1},length:1}});
 assert.deepEqual(stroke,{points:[{x:1,y:2},{x:3,y:4}],shape:null});
});

test("valid arrow data is normalized before rendering",()=>{
 const stroke=validateDrawingStroke({points:[{x:0,y:0}],shape:{type:"arrow",a:{x:0,y:0},b:{x:3,y:4},k:5,n:{x:0,y:2},length:5}});
 assert.equal(stroke.shape.n.x,0);
 assert.equal(stroke.shape.n.y,1);
});

test("arrow curvature and length follow a non-uniform viewport scale",()=>{
 const shape={type:"arrow",a:{x:2,y:3},b:{x:12,y:3},k:4,n:{x:0,y:1},length:10};
 const scaled=scaleDrawingShape(shape,2,3);
 assert.deepEqual(scaled.a,{x:4,y:9});
 assert.deepEqual(scaled.b,{x:24,y:9});
 assert.equal(scaled.length,20);
 assert.equal(scaled.n.x,0);
 assert.equal(scaled.n.y,1);
 assert.equal(scaled.k,12);
 // The transformed curve's normal offset must equal the affine transform of n*k.
 assert.equal(scaled.n.x*scaled.k,shape.n.x*shape.k*2);
 assert.equal(scaled.n.y*scaled.k,shape.n.y*shape.k*3);
});

test("diagonal arrow normal is transformed as a vector, not by average scale",()=>{
 const shape={type:"arrow",a:{x:0,y:0},b:{x:3,y:4},k:7,n:{x:-.8,y:.6},length:5};
 const scaled=scaleDrawingShape(shape,2,3);
 const expectedX=shape.n.x*2,expectedY=shape.n.y*3,mag=Math.hypot(expectedX,expectedY);
 assert.ok(Math.abs(scaled.n.x-expectedX/mag)<1e-12);
 assert.ok(Math.abs(scaled.n.y-expectedY/mag)<1e-12);
 assert.ok(Math.abs(scaled.k-mag*shape.k)<1e-12);
 assert.ok(Math.abs(scaled.length-Math.hypot(6,12))<1e-12);
});

test("all stroke points and supported shapes scale together",()=>{
 const stroke={points:[{x:1,y:2}],shape:{type:"ellipse",cx:3,cy:4,rx:5,ry:6}};
 assert.deepEqual(scaleDrawingStroke(stroke,2,3),{
  points:[{x:2,y:6}],shape:{type:"ellipse",cx:6,cy:12,rx:10,ry:18}
 });
});

test("symbol loading cancels the outgoing pointer before changing the symbol",async()=>{
 const source=await readFile(new URL("../modules/drawing-tools/v9-drawing-tools.js",import.meta.url),"utf8");
 const load=source.slice(source.indexOf("function load(next){"),source.indexOf("function fire(name,detail)",source.indexOf("function load(next){")));
 assert.ok(load.indexOf("cancelInteractionPointers()")<load.indexOf('symbol=validSymbol(next)?next:""'));
 assert.match(source,/fire\("pd:clear"\);clearHold\(\);cancelDrawingPointer\(\);active=null;strokes=\[\]/);
});
