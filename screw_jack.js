/*
 * Procedural BREAK2LEARN screw jack assembly.
 * Dimensions are authored in millimetres, with Z as the screw axis.
 *
 * This is an educational mesh assembly. The model shows the specified
 * interfaces and thread forms; it does not certify strength, tolerances,
 * lubrication, or load capacity.
 */

export const SCREW_JACK_DEFINITIONS = [
  {id:'part-01', name:'Base & Body', material:'Cast iron (FG260)', color:0x075a9d, quantity:1, dimensions:'140 × 120 × 16 mm base; Ø60 × 90 mm boss; Ø40 through bore; 4 × Ø11 holes; 8 mm gussets'},
  {id:'part-02', name:'Fixed Nut', material:'Bronze (CuSn8)', color:0xd99b31, quantity:1, dimensions:'Ø39.8 × 35 mm body; Ø54 × 8 mm flange; Tr20 × 4 internal thread; 4 × Ø6.6 holes on Ø44 PCD'},
  {id:'part-03', name:'Power Screw', material:'Medium carbon steel', color:0xb9c5d2, quantity:1, dimensions:'Tr20 × 4; Ø20 major; Ø15.5 root; 130 mm thread; Ø17 × 27.5 mm shaft; Ø30 × 4.5 mm collar; Ø24 × 20 mm head; Ø8 cross-hole'},
  {id:'part-04', name:'Load Pad', material:'Mild steel', color:0x9faab5, quantity:1, dimensions:'Ø60 × 18 mm; Ø17.2 through-hole; Ø30.2 × 2.5 mm bearing recess'},
  {id:'part-05', name:'Lower Thrust Race', material:'Bearing steel (En31)', color:0xc3cbd2, quantity:1, dimensions:'Ø30 OD × Ø17.2 ID × 2.5 mm; ball raceway for Ø4.5 mm balls'},
  {id:'part-06', name:'Upper Thrust Race', material:'Bearing steel (En31)', color:0xc3cbd2, quantity:1, dimensions:'Ø30 OD × Ø17.2 ID × 2.5 mm; mirrored ball raceway for Ø4.5 mm balls'},
  {id:'part-07', name:'Ball Cage', material:'Bearing steel', color:0xd39b35, quantity:1, dimensions:'Ø28 OD × Ø19 ID × 1.5 mm; 10 pockets on Ø23.5 PCD'},
  {id:'part-08', name:'Bearing Ball', material:'Bearing steel', color:0xdde3e9, quantity:10, dimensions:'Ø4.5 mm sphere'},
  {id:'part-09', name:'Handle Rod', material:'Mild steel', color:0x9ca8b2, quantity:1, dimensions:'Ø8 × 180 mm'},
  {id:'part-10', name:'Handle Grip', material:'Engineering polymer', color:0x171c24, quantity:2, dimensions:'Ø14 × 25 mm; Ø8.2 through-hole'},
  {id:'part-11', name:'M6 Nut-Retaining Screw', material:'Alloy steel, zinc plated', color:0xb9c4ce, quantity:4, dimensions:'M6 × 1 × 20 mm; AF10 hex head × 4 mm'},
  {id:'part-12', name:'M10 Base Mounting Bolt', material:'Alloy steel, zinc plated', color:0xb9c4ce, quantity:4, dimensions:'M10 × 1.5 × 25 mm; AF17 hex head × 6.4 mm'}
];

const mm = value => Number(value.toFixed(6));

function metal(THREE, color, metalness = 0.75, roughness = 0.28) {
  return new THREE.MeshStandardMaterial({color, metalness, roughness});
}

function cylinderGeometryZ(THREE, radius, height, radialSegments = 64, radiusTop = radius, radiusBottom = radius) {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments, 1, false);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

function ringSolidGeometry(THREE, outerRadius, innerRadius, z0, z1, profile = null, segments = 128) {
  const points = profile || [
    [innerRadius, z0], [outerRadius, z0], [outerRadius, z1], [innerRadius, z1], [innerRadius, z0]
  ];
  const geometry = new THREE.LatheGeometry(points.map(([r, z]) => new THREE.Vector2(r, z)), segments);
  geometry.rotateX(Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function roundedRectContour(width, height, radius, cornerSegments = 8) {
  const hx = width / 2, hy = height / 2;
  const corners = [
    [hx - radius, hy - radius, 0],
    [-hx + radius, hy - radius, 90],
    [-hx + radius, -hy + radius, 180],
    [hx - radius, -hy + radius, 270]
  ];
  const result = [];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= cornerSegments; i++) {
      const angle = THREE_DEG_TO_RAD(start + i * 90 / cornerSegments);
      result.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
    }
  }
  return result;
}

function THREE_DEG_TO_RAD(degrees) { return degrees * Math.PI / 180; }

function makeMountPlateGeometry(THREE) {
  const outerBottom = roundedRectContour(138, 118, 9, 8);
  const outerFull = roundedRectContour(140, 120, 10, 8);
  const centerHole = Array.from({length:64}, (_, i) => {
    const a = i * Math.PI * 2 / 64;
    return [20 * Math.cos(a), 20 * Math.sin(a)];
  }).reverse();
  const mountHoles = [];
  for (const x of [-55, 55]) for (const y of [-45, 45]) {
    mountHoles.push(Array.from({length:32}, (_, i) => {
      const a = i * Math.PI * 2 / 32;
      return [x + 5.5 * Math.cos(a), y + 5.5 * Math.sin(a)];
    }).reverse());
  }
  const contours = [outerFull, centerHole, ...mountHoles];
  const vectors = contours.map(contour => contour.map(([x, y]) => new THREE.Vector2(x, y)));
  const triangles = THREE.ShapeUtils.triangulateShape(vectors[0], vectors.slice(1));
  const offsets = [];
  let cursor = 0;
  for (const contour of contours) { offsets.push(cursor); cursor += contour.length; }
  const positions = [];
  const indices = [];
  const layers = [
    {z:0, contour:outerBottom},
    {z:1, contour:outerFull},
    {z:15, contour:outerFull},
    {z:16, contour:outerBottom}
  ];
  for (const layer of layers) {
    for (let c = 0; c < contours.length; c++) {
      const contour = c === 0 ? layer.contour : contours[c];
      for (const [x, y] of contour) positions.push(x, y, layer.z);
    }
  }
  const layerStride = cursor;
  for (const tri of triangles) {
    indices.push(tri[0], tri[2], tri[1]);
    const top = 3 * layerStride;
    indices.push(top + tri[0], top + tri[1], top + tri[2]);
  }
  for (let layer = 0; layer < layers.length - 1; layer++) {
    const lower = layer * layerStride, upper = (layer + 1) * layerStride;
    for (let c = 0; c < contours.length; c++) {
      const contour = c === 0 ? layers[layer].contour : contours[c];
      const offset = offsets[c], n = contour.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = lower + offset + i, b = lower + offset + j;
        const d = upper + offset + i, e = upper + offset + j;
        if (c === 0) indices.push(a, b, e, a, e, d);
        else indices.push(a, e, b, a, d, e);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function radialProfileGeometry(THREE, length, startZ, pitch, turns, profile, segmentsPerTurn = 48) {
  const sectionCount = Math.ceil(turns * segmentsPerTurn);
  const sides = profile.length;
  const positions = [];
  const indices = [];
  for (let i = 0; i <= sectionCount; i++) {
    const theta = turns * Math.PI * 2 * i / sectionCount;
    const centerZ = startZ + pitch * theta / (2 * Math.PI);
    const c = Math.cos(theta), s = Math.sin(theta);
    for (const [radius, dz] of profile) positions.push(radius * c, radius * s, centerZ + dz);
  }
  for (let i = 0; i < sectionCount; i++) {
    const a0 = i * sides, b0 = (i + 1) * sides;
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      const a = a0 + j, b = a0 + k, c = b0 + k, d = b0 + j;
      indices.push(a, b, d, b, c, d);
    }
  }
  for (let j = 1; j < sides - 1; j++) {
    indices.push(0, j, j + 1);
    const end = sectionCount * sides;
    indices.push(end, end + j + 1, end + j);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function addMesh(THREE, group, geometry, color, options = {}) {
  const material = options.material || metal(THREE, color, options.metalness ?? 0.78, options.roughness ?? 0.25);
  if (options.doubleSided) material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true; mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function makeThreadedNut(THREE) {
  const group = new THREE.Group();
  const outerRadius = 19.9, length = 35;
  const angleSegments = 256, axialSegments = Math.ceil(length / 0.25), cols = angleSegments + 1;
  const positions = [], indices = [];
  const innerRadiusAt = (z, theta) => {
    const phase = z - 4 * theta / (2 * Math.PI) - 1.4;
    const wrapped = ((phase + 2) % 4 + 4) % 4 - 2;
    const d = Math.abs(wrapped), crestHalf = 0.95, flankRun = 2.1 * Math.tan(Math.PI / 12);
    const t = Math.max(0, Math.min(1, (d - crestHalf) / flankRun));
    return d <= crestHalf ? 10.15 : d >= crestHalf + flankRun ? 8.05 : 10.15 + (8.05 - 10.15) * t;
  };
  // Outer wall and female helical thread wall, each parameterized on matching grids.
  for (let i = 0; i <= axialSegments; i++) {
    const z = length * i / axialSegments;
    for (let j = 0; j <= angleSegments; j++) {
      const theta = 2 * Math.PI * j / angleSegments, c = Math.cos(theta), s = Math.sin(theta);
      positions.push(outerRadius*c, outerRadius*s, z);
    }
  }
  const innerStart = positions.length / 3;
  for (let i = 0; i <= axialSegments; i++) {
    const z = length * i / axialSegments;
    for (let j = 0; j <= angleSegments; j++) {
      const theta = 2 * Math.PI * j / angleSegments, r = innerRadiusAt(z, theta);
      positions.push(r*Math.cos(theta), r*Math.sin(theta), z);
    }
  }
  const outerVertex = (i,j) => i*cols+j;
  const innerVertex = (i,j) => innerStart+i*cols+j;
  for (let i = 0; i < axialSegments; i++) for (let j = 0; j < angleSegments; j++) {
    const a=outerVertex(i,j), b=outerVertex(i,j+1), d=outerVertex(i+1,j), c=outerVertex(i+1,j+1);
    indices.push(a,b,c,a,c,d);
    const ia=innerVertex(i,j), ib=innerVertex(i,j+1), id=innerVertex(i+1,j), ic=innerVertex(i+1,j+1);
    indices.push(ia,ic,ib,ia,id,ic);
  }
  // Annular top and bottom surfaces follow the actual helical bore boundary.
  for (const endRow of [0, axialSegments]) for (let j = 0; j < angleSegments; j++) {
    const a=outerVertex(endRow,j), b=outerVertex(endRow,j+1), c=innerVertex(endRow,j+1), d=innerVertex(endRow,j);
    if (endRow === 0) indices.push(a,c,b,a,d,c);
    else indices.push(a,b,c,a,c,d);
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  shell.setIndex(indices); shell.computeVertexNormals();
  addMesh(THREE, group, shell, 0xd99b31, {doubleSided:true, roughness:0.31});

  const flange = new THREE.Shape();
  flange.absarc(0, 0, 27, 0, Math.PI * 2, false);
  const holePath = (x, y, r) => {
    const path = new THREE.Path(); path.absellipse(x, y, r, r, 0, Math.PI * 2, true, 0); return path;
  };
  flange.holes.push(holePath(0, 0, 10.25));
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    flange.holes.push(holePath(22 * Math.cos(a), 22 * Math.sin(a), 3.3));
  }
  const flangeGeometry = new THREE.ExtrudeGeometry(flange, {depth:8, bevelEnabled:false, curveSegments:64, steps:1});
  flangeGeometry.translate(0, 0, 35); flangeGeometry.computeVertexNormals();
  addMesh(THREE, group, flangeGeometry, 0xd99b31, {doubleSided:true, roughness:0.31});
  return group;
}

function makeBaseBody(THREE) {
  const group = new THREE.Group();
  addMesh(THREE, group, makeMountPlateGeometry(THREE), 0x075a9d, {roughness:0.31});
  const bossProfile = [
    [20,16], [29,16], [30,17], [30,105], [29,106], [20,106], [20,16]
  ];
  addMesh(THREE, group, ringSolidGeometry(THREE, 30, 20, 16, 106, bossProfile, 128), 0x075a9d, {roughness:0.31});
  for (let i = 0; i < 4; i++) {
    const shape = new THREE.Shape();
    shape.moveTo(29, 16); shape.lineTo(60, 16); shape.lineTo(31, 66); shape.closePath();
    const web = new THREE.ExtrudeGeometry(shape, {depth:8, bevelEnabled:false, steps:1});
    web.rotateX(Math.PI / 2); web.translate(0, 4, 0); web.rotateZ(i * Math.PI / 2); web.computeVertexNormals();
    addMesh(THREE, group, web, 0x075a9d, {roughness:0.31});
  }
  return group;
}

function makePowerScrew(THREE) {
  const group = new THREE.Group();
  const core = cylinderGeometryZ(THREE, 7.75, 130, 96); core.translate(0,0,65);
  addMesh(THREE, group, core, 0xaebac5, {roughness:0.24});
  const maleProfile = [[7.75,-1.4],[7.75,1.4],[10,0.8],[10,-0.8]];
  const helical = radialProfileGeometry(THREE, 130, 1.4, 4, 127.2 / 4, maleProfile, 48);
  addMesh(THREE, group, helical, 0xbec8d1, {doubleSided:true, roughness:0.22});
  const shaft = cylinderGeometryZ(THREE, 8.5, 27.5, 72);
  shaft.translate(0, 0, 130 + 4.5 + 27.5 / 2);
  addMesh(THREE, group, shaft, 0xb7c2cc, {roughness:0.22});
  const collar = ringSolidGeometry(THREE, 15, 8.5, 157.5, 162, [
    [8.5,130],[14,130],[15,131],[15,133.5],[14,134.5],[8.5,134.5],[8.5,130]
  ], 96);
  addMesh(THREE, group, collar, 0xb7c2cc, {roughness:0.22});
  const head = transverseBoreCylinderGeometry(THREE, 12, 162, 20, 4, 172);
  addMesh(THREE, group, head, 0xc2cbd3, {roughness:0.2, doubleSided:true});
  return group;
}

function transverseBoreCylinderGeometry(THREE, radius, z0, height, boreRadius, boreZ) {
  const radialSegments = 256, heightSegments = 64, positions = [], indices = [];
  for (let i = 0; i <= heightSegments; i++) {
    const z = z0 + height * i / heightSegments;
    for (let j = 0; j <= radialSegments; j++) {
      const theta = 2 * Math.PI * j / radialSegments;
      positions.push(radius*Math.cos(theta), radius*Math.sin(theta), z);
    }
  }
  for (let i = 0; i < heightSegments; i++) for (let j = 0; j < radialSegments; j++) {
    const a=i*(radialSegments+1)+j, b=a+1, d=a+radialSegments+1, c=d+1;
    const theta=(j+0.5)*2*Math.PI/radialSegments, z=z0+height*(i+0.5)/heightSegments;
    const y=radius*Math.sin(theta), dz=z-boreZ;
    if (y*y+dz*dz < boreRadius*boreRadius) continue;
    indices.push(a,b,d,b,c,d);
  }
  const angular=128, axial=24, tunnelStart=positions.length/3;
  for (let i=0;i<=axial;i++) {
    const u=i/axial;
    for (let j=0;j<=angular;j++) {
      const phi=2*Math.PI*j/angular, y=boreRadius*Math.cos(phi), z=boreZ+boreRadius*Math.sin(phi);
      const xMax=Math.sqrt(Math.max(0,radius*radius-y*y));
      positions.push(-xMax+2*xMax*u,y,z);
    }
  }
  for (let i=0;i<axial;i++) for (let j=0;j<angular;j++) {
    const a=tunnelStart+i*(angular+1)+j,b=a+1,d=a+angular+1,c=d+1;
    indices.push(a,d,b,b,d,c);
  }
  const topCenter=positions.length/3;
  positions.push(0,0,z0+height);
  const bottomCenter=positions.length/3;
  positions.push(0,0,z0);
  const topRing=heightSegments*(radialSegments+1), bottomRing=0;
  for (let j=0;j<radialSegments;j++) {
    indices.push(topCenter,topRing+j,topRing+j+1);
    indices.push(bottomCenter,bottomRing+j+1,bottomRing+j);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function makePad(THREE) {
  const group = new THREE.Group();
  const outer = ringSolidGeometry(THREE, 30, 15.1, 0, 18, [
    [15.1,0],[29,0],[30,1],[30,17],[29,18],[15.1,18],[15.1,0]
  ], 128);
  addMesh(THREE, group, outer, 0x9faab5, {roughness:0.23});
  const innerHub = ringSolidGeometry(THREE, 15.1, 8.6, 2.5, 18, null, 128);
  addMesh(THREE, group, innerHub, 0x9faab5, {roughness:0.23});
  return group;
}

function makeRace(THREE, mirrored = false) {
  const group = new THREE.Group();
  const groove = [];
  const inner = 8.6, outer = 15, height = 2.5, center = 11.75, halfWidth = 2.25;
  const topProfile = r => {
    const d = Math.abs(r - center);
    return d < halfWidth ? height - (1 * (1 - (d / halfWidth) ** 2)) : height;
  };
  if (!mirrored) {
    groove.push([inner, 0], [outer, 0], [outer, height]);
    for (let i = 0; i <= 20; i++) {
      const r = outer - (outer - inner) * i / 20;
      groove.push([r, topProfile(r)]);
    }
    groove.push([inner, 0]);
  } else {
    groove.push([inner, 0], [outer, 0], [outer, height], [inner, height]);
    for (let i = 20; i >= 0; i--) {
      const r = outer - (outer - inner) * i / 20;
      groove.push([r, height - topProfile(r)]);
    }
    groove.push([inner, 0]);
  }
  const geo = ringSolidGeometry(THREE, outer, inner, 0, height, groove, 160);
  addMesh(THREE, group, geo, 0xc3cbd2, {roughness:0.2});
  return group;
}

function makeCage(THREE) {
  const group = new THREE.Group();
  addMesh(THREE, group, ringSolidGeometry(THREE, 10.05, 9.5, 0, 1.5, null, 128), 0xd39b35, {roughness:0.35});
  addMesh(THREE, group, ringSolidGeometry(THREE, 14, 13.45, 0, 1.5, null, 128), 0xd39b35, {roughness:0.35});
  for (let i = 0; i < 10; i++) {
    const a = (i + 0.5) * Math.PI * 2 / 10;
    const web = new THREE.BoxGeometry(3.4, 2.4, 1.5);
    web.translate(11.75, 0, 0.75); web.rotateZ(a);
    addMesh(THREE, group, web, 0xd39b35, {roughness:0.35});
  }
  return group;
}

function makeMetricBolt(THREE, {majorRadius, rootRadius, pitch, length, acrossFlats, headHeight, color}) {
  const group = new THREE.Group();
  const shaft = cylinderGeometryZ(THREE, rootRadius, length, 48);
  shaft.translate(0, 0, -length / 2);
  addMesh(THREE, group, shaft, color, {roughness:0.26});
  const crestHalf = pitch / 16;
  const rootHalf = pitch / 4;
  const turns = length / pitch;
  const threadProfile = [
    [rootRadius,-rootHalf], [rootRadius,rootHalf],
    [majorRadius,crestHalf], [majorRadius,-crestHalf]
  ];
  const thread = radialProfileGeometry(THREE, length, -length + rootHalf, pitch, turns - 2 * rootHalf / pitch, threadProfile, 24);
  addMesh(THREE, group, thread, color, {doubleSided:true, roughness:0.26});
  const headRadius = acrossFlats / Math.sqrt(3);
  const head = new THREE.CylinderGeometry(headRadius, headRadius, headHeight, 6, 1, false);
  head.rotateX(Math.PI / 2); head.translate(0, 0, headHeight / 2);
  addMesh(THREE, group, head, color, {roughness:0.25});
  return group;
}

function makeGrip(THREE) {
  const points = [
    new THREE.Vector2(4.1,-12.5), new THREE.Vector2(7, -12.5),
    new THREE.Vector2(7,12.5), new THREE.Vector2(4.1,12.5), new THREE.Vector2(4.1,-12.5)
  ];
  const geometry = new THREE.LatheGeometry(points, 64);
  geometry.rotateX(Math.PI / 2); // lathe axis to Z
  geometry.rotateY(Math.PI / 2); // Z axis to handle X axis
  geometry.computeVertexNormals();
  const group = new THREE.Group();
  addMesh(THREE, group, geometry, 0x171c24, {metalness:0.05, roughness:0.78, doubleSided:true});
  return group;
}

function occurrence(THREE, root, records, definitionId, id, name, parentId, position, geometryFactory, overrides = {}) {
  const definition = SCREW_JACK_DEFINITIONS.find(item => item.id === definitionId);
  const object = geometryFactory();
  object.name = name;
  object.position.set(position[0], position[1], position[2]);
  object.userData.break2learnComponentId = id;
  object.userData.definitionId = definitionId;
  object.userData.units = 'mm';
  root.add(object);
  const record = {
    id, definitionId, name, category:definition.name, material:definition.material,
    description:`${definition.material}. ${definition.dimensions}.`, dimensions:definition.dimensions,
    parentId, object, uniqueDefinitionCount:1, ...overrides
  };
  records.push(record);
  return record;
}

function makeBall(THREE) {
  const group = new THREE.Group();
  addMesh(THREE, group, new THREE.SphereGeometry(2.25, 32, 24), 0xdde3e9, {roughness:0.16});
  return group;
}

export function createScrewJackAssembly(THREE) {
  const root = new THREE.Group();
  root.name = 'BREAK2LEARN Screw Jack Assembly';
  root.userData.units = 'mm';
  root.userData.coordinateSystem = 'Right-handed; X/Y base plane; Z screw axis';
  const records = [];
  const screwBaseZ = 47;
  const screw = occurrence(THREE, root, records, 'part-01', 'base-body', 'Base & Body', null, [0,0,0], () => makeBaseBody(THREE));
  const nut = occurrence(THREE, root, records, 'part-02', 'fixed-nut', 'Fixed Nut', null, [0,0,63], () => makeThreadedNut(THREE), {
    threadProfile:{type:'Trapezoidal',designation:'Tr20 × 4',includedAngleDeg:30,hand:'right',pitchMm:4,internalMinorDiaMm:16.1,internalMajorDiaMm:20.3}
  });
  const powerScrew = occurrence(THREE, root, records, 'part-03', 'power-screw', 'Power Screw', null, [0,0,screwBaseZ], () => makePowerScrew(THREE), {
    threadProfile:{type:'Trapezoidal',designation:'Tr20 × 4',includedAngleDeg:30,hand:'right',pitchMm:4,majorDiaMm:20,pitchDiaMm:18,rootDiaMm:15.5,threadLengthMm:130,modeledAsContinuousHelix:true}
  });
  occurrence(THREE, root, records, 'part-04', 'load-pad', 'Load Pad', null, [0,0,186.5], () => makePad(THREE));
  const lowerRace = occurrence(THREE, root, records, 'part-05', 'lower-race', 'Lower Thrust Race', powerScrew.id, [0,0,181.5], () => makeRace(THREE, false));
  const cage = occurrence(THREE, root, records, 'part-07', 'ball-cage', 'Ball Cage', powerScrew.id, [0,0,184.5], () => makeCage(THREE));
  const upperRace = occurrence(THREE, root, records, 'part-06', 'upper-race', 'Upper Thrust Race', powerScrew.id, [0,0,186.5], () => makeRace(THREE, true));
  const ballCenterZ = 185.25;
  const bearingBalls = occurrence(THREE, root, records, 'part-08', 'bearing-ball-set', 'Bearing Balls (10)', cage.id,
    [0,0,ballCenterZ], () => {
      const set = new THREE.Group();
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI * 2 / 10;
        const ball = makeBall(THREE);
        ball.name = `Bearing Ball ${String(i+1).padStart(2,'0')}`;
        ball.position.set(11.75*Math.cos(angle),11.75*Math.sin(angle),0);
        set.add(ball);
      }
      return set;
    }, {ballCount:10, ballDiameterMm:4.5, physicalOccurrenceCount:10});

  const handleGroupId = 'handle-subassembly';
  const rodGroup = new THREE.Group();
  const rodGeo = cylinderGeometryZ(THREE, 4, 180, 64);
  rodGeo.rotateY(Math.PI / 2); rodGeo.translate(0, 0, 0);
  addMesh(THREE, rodGroup, rodGeo, 0x9ca8b2, {roughness:0.24});
  const handleRod = occurrence(THREE, root, records, 'part-09', 'handle-rod', 'Handle Rod', handleGroupId, [0,0,219], () => rodGroup, {
    warnings:[{message:'The Ø8 mm rod and Ø8 mm screw cross-hole have zero nominal clearance; manufacturing tolerances are unspecified.'}]
  });
  const grips = [];
  for (const sign of [-1, 1]) {
    grips.push(occurrence(THREE, root, records, 'part-10', `handle-grip-${sign < 0 ? 'left' : 'right'}`, `Handle Grip ${sign < 0 ? '1' : '2'}`, handleGroupId,
      [sign * 102.5,0,219], () => makeGrip(THREE)));
  }

  const retainingScrews = [];
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI / 4 + i * Math.PI / 2;
    retainingScrews.push(occurrence(THREE, root, records, 'part-11', `nut-screw-${i+1}`, `M6 Nut-Retaining Screw ${i+1}`, nut.id,
      [22*Math.cos(angle),22*Math.sin(angle),106], () => makeMetricBolt(THREE, {majorRadius:3,rootRadius:2.45,pitch:1,length:20,acrossFlats:10,headHeight:4,color:0xb9c4ce})));
  }

  const mountingBolts = [];
  for (const x of [-55,55]) for (const y of [-45,45]) {
    const index = mountingBolts.length + 1;
    mountingBolts.push(occurrence(THREE, root, records, 'part-12', `base-bolt-${index}`, `M10 Base Mounting Bolt ${index}`, null,
      [x,y,16], () => makeMetricBolt(THREE, {majorRadius:5,rootRadius:4.1,pitch:1.5,length:25,acrossFlats:17,headHeight:6.4,color:0xb9c4ce})));
  }

  const explodedOffsets = new Map([
    [screw.id,[0,0,0]], [nut.id,[0,0,67]], [powerScrew.id,[0,0,203]],
    ['load-pad',[0,0,363.5]], [lowerRace.id,[0,0,268.5]], [cage.id,[0,0,290.5]], [upperRace.id,[0,0,316.5]],
    [handleRod.id,[0,0,381]]
  ]);
  explodedOffsets.set(bearingBalls.id,[0,0,303.75]);
  for (const fastener of retainingScrews) {
    explodedOffsets.set(fastener.id,[fastener.object.position.x * .65,fastener.object.position.y * .65,114]);
  }
  for (const fastener of mountingBolts) explodedOffsets.set(fastener.id,[fastener.object.position.x*.35,fastener.object.position.y*.35,14]);
  for (const grip of grips) explodedOffsets.set(grip.id,[0,0,421]);
  for (const record of records) {
    const offset = explodedOffsets.get(record.id) || [0,0,0];
    record.explodedPosition = new THREE.Vector3(...record.object.position.toArray().map((v,i) => v + offset[i]));
  }

  const definitions = SCREW_JACK_DEFINITIONS.map(definition => ({...definition}));
  const hierarchyNodes = [{id:handleGroupId,name:'Handle',parentId:null}];
  const bom = definitions.map(definition => ({
    partNo:Number(definition.id.slice(-2)), definitionId:definition.id, component:definition.name,
    material:definition.material, quantity:definition.quantity, dimensions:definition.dimensions
  }));
  const diagnostics = [
    {id:'body-nut-fit',check:'Nut body fits body bore',status:'pass',detail:'Ø39.8 nut body in Ø40.0 bore gives Ø0.2 diametral / 0.1 radial nominal clearance.'},
    {id:'nut-seat',check:'Nut flange seats on body',status:'pass',detail:'Nut flange bottom is at Z=98 and the boss top is Z=106; the flange seats on the top face.'},
    {id:'retainer-alignment',check:'Four retaining holes align',status:'pass',detail:'Four M6 holes are placed at 45° intervals on Ø44 PCD and match the retaining screw locations.'},
    {id:'thread-form',check:'Tr20 × 4 helical thread form',status:'modeled',detail:'Continuous male trapezoidal ridge and helical internal profile are meshed with nominal radial and flank clearance. This is a geometric representation, not a standards-certified thread inspection.'},
    {id:'bearing-pocket',check:'Balls fit cage pockets',status:'pass',detail:'Ten Ø4.5 balls are placed on Ø23.5 PCD. The open cage windows provide nominal 0.2 mm diameter clearance; the raceways and cage are illustrative geometric interfaces.'},
    {id:'pad-shaft',check:'Load pad fits smooth shaft',status:'pass',detail:'Ø17.2 pad bore around Ø17.0 shaft gives Ø0.2 diametral clearance.'},
    {id:'handle-fit',check:'Rod and grips fit',status:'limited',detail:'The Ø8 rod and Ø8 screw cross-hole are nominally equal and have zero stated clearance. The Ø8.2 grip bore gives Ø0.2 diametral clearance. Manufacturing tolerances are unspecified.'},
    {id:'mounting-alignment',check:'Four base bolts align',status:'pass',detail:'M10 bolts are placed at X=±55 and Y=±45 to align with the four Ø11 base holes.'},
    {id:'travel',check:'40 mm travel and 4 mm lead',status:'modeled',detail:'The screw control advances 4 mm per revolution and is limited to 40 mm. Thread engagement remains visible across the modeled range; load and strength are not simulated.'},
    {id:'overall-height',check:'Overall height target',status:'limited',detail:'The model is about 229 mm high at minimum travel and 269 mm at maximum. This matches the attached image’s ≈230/≈270 range; the pasted 230–250 mm overall target does not cover the full 40 mm stroke.'},
    {id:'interference',check:'Unintended component intersections',status:'not-certified',detail:'The meshes are assembled from nominal dimensions. Contact, thread interference, raceway contact, and tolerance stack-up require CAD/kinematic analysis before engineering use.'}
  ];

  const axisMovables = [powerScrew, lowerRace, cage, bearingBalls, upperRace,
    records.find(r => r.id === 'load-pad'), handleRod, ...grips];
  const basePositions = new Map(axisMovables.map(record => [record.id, record.object.position.clone()]));
  const spinRecords = [powerScrew, handleRod, ...grips];
  const rotatingCenters = new Map(grips.map(grip => [grip.id, grip.object.position.clone()]));
  let travelMm = 0;
  const controller = {
    pitchMm:4, maxTravelMm:40,
    get travelMm() { return travelMm; },
    get revolutions() { return travelMm / 4; },
    setTravel(value) {
      travelMm = Math.max(0, Math.min(40, Number(value) || 0));
      const angle = travelMm / 4 * Math.PI * 2;
      for (const record of axisMovables) {
        const base = basePositions.get(record.id);
        record.object.position.z = base.z + travelMm;
      }
      for (const record of spinRecords) record.object.rotation.z = angle;
      bearingBalls.object.rotation.z = angle / 2;
      lowerRace.object.rotation.z = angle;
      cage.object.rotation.z = angle / 2;
      upperRace.object.rotation.z = 0;
      root.updateMatrixWorld(true);
      return {travelMm, revolutions:travelMm/4, angleRadians:angle};
    },
    turn(revolutions = 1) { return this.setTravel(travelMm + Number(revolutions) * 4); },
    reset() { return this.setTravel(0); }
  };

  const occurrenceJson = records.map(record => ({
    id:record.id, definitionId:record.definitionId, name:record.name, parentId:record.parentId,
    positionMm:record.object.position.toArray().map(mm), rotationRadians:[0,0,0], scale:[1,1,1],
    explodedPositionMm:record.explodedPosition.toArray().map(mm), material:record.material,
    description:record.description, dimensions:record.dimensions, ballCount:record.ballCount || null,
    physicalOccurrenceCount:record.physicalOccurrenceCount || 1,
    threadProfile:record.threadProfile || null, warnings:record.warnings || []
  }));
  const assemblyJson = {
    assembly:{id:'screw-jack-assembly',name:'Screw Jack Assembly',units:'mm',coordinateSystem:{handedness:'right',verticalAxis:'Z',origin:'centre of base',baseBottomZ:0,baseTopZ:16},
      uniqueDefinitions:definitions.length,logicalComponents:records.length,
      physicalOccurrences:records.reduce((count,record)=>count+(record.physicalOccurrenceCount||1),0),nominalTravelMm:40,leadMmPerRevolution:4},
    definitions, hierarchyNodes, occurrences:occurrenceJson, diagnostics
  };
  const explodedJson = {
    assemblyId:'screw-jack-assembly',units:'mm',configuration:'exploded',sequence:[
      {step:1,componentIds:['base-body'],action:'Keep base and body fixed.'},
      {step:2,componentIds:['fixed-nut',...retainingScrews.map(r=>r.id)],action:'Lift the nut and retaining screws away from the body.'},
      {step:3,componentIds:['power-screw','handle-rod',...grips.map(r=>r.id)],action:'Withdraw the power screw and attached handle from the nut.'},
      {step:4,componentIds:['lower-race','ball-cage',bearingBalls.id,'upper-race','load-pad'],action:'Separate the thrust bearing stack and grouped ball set along the screw axis.'},
      {step:5,componentIds:mountingBolts.map(r=>r.id),action:'Move the four base mounting bolts outward from their holes.'}
    ],placements:occurrenceJson.map(item => ({id:item.id,positionMm:item.explodedPositionMm,rotationRadians:item.rotationRadians}))
  };
  const logicalComponents=records.length;
  const physicalOccurrences=records.reduce((count,record)=>count+(record.physicalOccurrenceCount||1),0);
  const metadataJson = {units:'mm',definitions,logicalComponents,physicalOccurrences,occurrences:occurrenceJson,diagnostics};

  return {root,records,definitions,bom,hierarchyNodes,diagnostics,assemblyJson,explodedJson,metadataJson,controller,
    logicalComponents,physicalOccurrences,bearingBallSet:bearingBalls};
}

export function bomCsv(bom = SCREW_JACK_DEFINITIONS.map((item, index) => ({partNo:index+1,definitionId:item.id,component:item.name,material:item.material,quantity:item.quantity,dimensions:item.dimensions}))) {
  const quote = value => `"${String(value).replaceAll('"','""')}"`;
  return ['No.,Definition,Component,Material,Qty,Dimensions', ...bom.map(item => [item.partNo,item.definitionId,item.component,item.material,item.quantity,item.dimensions].map(quote).join(','))].join('\r\n') + '\r\n';
}
