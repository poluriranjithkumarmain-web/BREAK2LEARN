const AXES = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1]
};

function oriented(THREE, object, axis = 'z', position = [0, 0, 0]) {
  const vector = new THREE.Vector3(...AXES[axis || 'z']);
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), vector);
  object.position.set(...position);
  return object;
}

function orientedCylinder(THREE, object, axis = 'z', position = [0, 0, 0]) {
  const vector = new THREE.Vector3(...AXES[axis || 'z']);
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector);
  object.position.set(...position);
  return object;
}

function ringGeometry(THREE, innerRadius, outerRadius, length, segments = 64) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerRadius, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, innerRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: length, bevelEnabled: false, curveSegments: segments});
  geometry.translate(0, 0, -length / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function plateGeometry(THREE, feature) {
  const width = feature.width, height = feature.height, length = feature.length;
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, -height / 2); shape.lineTo(width / 2, -height / 2);
  shape.lineTo(width / 2, height / 2); shape.lineTo(-width / 2, height / 2); shape.closePath();
  for (const holeSpec of feature.holes || []) {
    const hole = new THREE.Path();
    hole.absarc(holeSpec[0], holeSpec[1], holeSpec[2], 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: length, bevelEnabled: false, curveSegments: 32});
  geometry.translate(0, 0, -length / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function hexGeometry(THREE, feature) {
  const shape = new THREE.Shape();
  const radius = feature.acrossFlats / Math.sqrt(3);
  const phase = Math.PI / 6;
  for (let i = 0; i < 6; i++) {
    const angle = phase + i * Math.PI / 3;
    const x = radius * Math.cos(angle), y = radius * Math.sin(angle);
    if (i) shape.lineTo(x, y); else shape.moveTo(x, y);
  }
  shape.closePath();
  if (feature.boreRadius) {
    const hole = new THREE.Path(); hole.absarc(0, 0, feature.boreRadius, 0, Math.PI * 2, true); shape.holes.push(hole);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: feature.length, bevelEnabled: false, curveSegments: 24});
  geometry.translate(0, 0, -feature.length / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function flangeGeometry(THREE, feature) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, feature.outerRadius, 0, Math.PI * 2, false);
  const bore = new THREE.Path(); bore.absarc(0, 0, feature.innerRadius, 0, Math.PI * 2, true); shape.holes.push(bore);
  const count = feature.holeCount || 0;
  for (let i = 0; i < count; i++) {
    const angle = feature.holeAngleOffset || 0;
    const a = angle + i * Math.PI * 2 / count;
    const hole = new THREE.Path();
    hole.absarc(feature.boltCircleRadius * Math.cos(a), feature.boltCircleRadius * Math.sin(a), feature.holeRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: feature.length, bevelEnabled: false, curveSegments: feature.segments || 48});
  geometry.translate(0, 0, -feature.length / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function keyedShaftGeometry(THREE, feature) {
  const radius = feature.radius, halfWidth = feature.keywayWidth / 2;
  const angle = Math.asin(halfWidth / radius);
  const points = [];
  for (let i = 0; i <= 72; i++) {
    const a = angle + (Math.PI * 2 - 2 * angle) * i / 72;
    points.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  points.push([radius - feature.keywayDepth, -halfWidth]);
  points.push([radius - feature.keywayDepth, halfWidth]);
  const shape = new THREE.Shape();
  points.forEach(([x, y], index) => index ? shape.lineTo(x, y) : shape.moveTo(x, y));
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: feature.length, bevelEnabled: false, curveSegments: 16});
  geometry.translate(0, 0, -feature.length / 2);
  // Profile x/y become shaft section Y/Z, and extrusion becomes the X axis.
  geometry.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  geometry.computeVertexNormals();
  return geometry;
}

function involute(alpha) {
  return Math.tan(alpha) - alpha;
}

function gearPoints(teeth, module, pressureAngleDeg = 20) {
  const pitchRadius = teeth * module / 2;
  const rootRadius = pitchRadius - 1.25 * module;
  const outerRadius = pitchRadius + module;
  const baseRadius = pitchRadius * Math.cos(pressureAngleDeg * Math.PI / 180);
  const halfPitch = Math.PI / (2 * teeth);
  const pitchInvolute = involute(pressureAngleDeg * Math.PI / 180);
  const baseAngle = Math.acos(Math.min(1, baseRadius / pitchRadius));
  const rootHalf = halfPitch + pitchInvolute;
  const points = [];
  for (let tooth = 0; tooth < teeth; tooth++) {
    const center = tooth * 2 * Math.PI / teeth;
    const radii = [rootRadius, baseRadius, baseRadius + (outerRadius - baseRadius) * .25,
      baseRadius + (outerRadius - baseRadius) * .5, baseRadius + (outerRadius - baseRadius) * .75, outerRadius];
    const halfAt = radius => radius <= baseRadius
      ? rootHalf
      : Math.max(0, halfPitch + pitchInvolute - involute(Math.acos(Math.min(1, baseRadius / radius))));
    points.push([rootRadius * Math.cos(center - rootHalf), rootRadius * Math.sin(center - rootHalf)]);
    for (const radius of radii.slice(1)) {
      const half = halfAt(radius);
      points.push([radius * Math.cos(center - half), radius * Math.sin(center - half)]);
    }
    for (const radius of [...radii.slice(1).reverse()]) {
      const half = halfAt(radius);
      points.push([radius * Math.cos(center + half), radius * Math.sin(center + half)]);
    }
    points.push([rootRadius * Math.cos(center + rootHalf), rootRadius * Math.sin(center + rootHalf)]);
  }
  return {points, rootRadius, outerRadius, pitchRadius};
}

function makeGear(THREE, feature) {
  const {points, rootRadius} = gearPoints(feature.teeth, feature.module, feature.pressureAngleDeg || 20);
  const shape = new THREE.Shape();
  points.forEach(([x, y], index) => index ? shape.lineTo(x, y) : shape.moveTo(x, y));
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, feature.boreRadius || 0, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: feature.width, bevelEnabled: false, curveSegments: 2});
  geometry.translate(0, 0, -feature.width / 2);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry);
  mesh.name = `Involute approximation, ${feature.teeth} teeth`;
  mesh.userData.pitchDiameterMm = 2 * feature.module * feature.teeth / 2;
  mesh.userData.rootRadiusMm = rootRadius;
  return mesh;
}

function makeSpring(THREE, feature) {
  const points = [];
  const turns = feature.turns || 5;
  const samples = Math.max(60, Math.ceil(turns * 24));
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const angle = t * turns * Math.PI * 2;
    const z = (t - .5) * feature.length;
    points.push(new THREE.Vector3(feature.radius * Math.cos(angle), feature.radius * Math.sin(angle), z));
  }
  const path = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(path, samples, feature.wireRadius || .6, 6, false);
  const mesh = new THREE.Mesh(geometry);
  return oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
}

function makeVolute(THREE, feature) {
  const segments = feature.segments || 96;
  const inner = feature.innerRadius;
  const outerStart = feature.outerRadiusStart || feature.outerRadius;
  const outerEnd = feature.outerRadiusEnd || feature.outerRadius;
  const depth = feature.depth;
  const vertices = [];
  const indices = [];
  for (let side = 0; side < 2; side++) {
    const z = (side ? 1 : -1) * depth / 2;
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      const a = t * Math.PI * 2;
      const outerRadius = outerStart + (outerEnd - outerStart) * t;
      vertices.push(inner * Math.cos(a), inner * Math.sin(a), z);
      vertices.push(outerRadius * Math.cos(a), outerRadius * Math.sin(a), z);
    }
  }
  const sideOffset = segments * 2;
  for (let i = 0; i < segments; i++) {
    const n = (i + 1) % segments;
    const a = 2 * i, b = 2 * n;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
    indices.push(a + sideOffset, a + sideOffset + 1, b + sideOffset,
      b + sideOffset, a + sideOffset + 1, b + sideOffset + 1);
    indices.push(a, a + sideOffset, b, b, a + sideOffset, b + sideOffset);
    indices.push(a + 1, b + 1, a + sideOffset + 1, b + 1, b + sideOffset + 1, a + sideOffset + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry);
  return oriented(THREE, mesh, feature.axis || 'x', feature.position || [0, 0, 0]);
}

function createFeature(THREE, feature) {
  let mesh;
  switch (feature.type) {
    case 'box':
      mesh = new THREE.Mesh(new THREE.BoxGeometry(...feature.size));
      mesh.position.set(...(feature.position || [0, 0, 0]));
      if (feature.rotation) mesh.rotation.set(...feature.rotation);
      break;
    case 'sphere':
      mesh = new THREE.Mesh(new THREE.SphereGeometry(feature.radius, feature.segments || 24, feature.segments || 16));
      mesh.position.set(...(feature.position || [0, 0, 0]));
      break;
    case 'cylinder':
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(feature.radiusTop ?? feature.radius, feature.radiusBottom ?? feature.radius, feature.length, feature.segments || 32));
      orientedCylinder(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'ring':
      mesh = new THREE.Mesh(ringGeometry(THREE, feature.innerRadius, feature.outerRadius, feature.length, feature.segments || 48));
      oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'plate':
      mesh = new THREE.Mesh(plateGeometry(THREE, feature));
      oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'hex':
      mesh = new THREE.Mesh(hexGeometry(THREE, feature));
      oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'flange':
      mesh = new THREE.Mesh(flangeGeometry(THREE, feature));
      oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'keyed_shaft':
      mesh = new THREE.Mesh(keyedShaftGeometry(THREE, feature));
      mesh.position.set(...(feature.position || [0, 0, 0]));
      break;
    case 'gear':
      mesh = makeGear(THREE, feature);
      oriented(THREE, mesh, feature.axis || 'z', feature.position || [0, 0, 0]);
      break;
    case 'spring': return makeSpring(THREE, feature);
    case 'volute': return makeVolute(THREE, feature);
    case 'thread': {
      const points = [];
      const turns = feature.length / feature.pitch;
      const samples = Math.max(60, Math.ceil(turns * 24));
      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const angle = t * turns * Math.PI * 2;
        points.push(new THREE.Vector3(feature.radius * Math.cos(angle), feature.radius * Math.sin(angle), (t - .5) * feature.length));
      }
      const meshThread = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), samples, feature.ridgeRadius || .35, 5, false));
      return oriented(THREE, meshThread, feature.axis || 'z', feature.position || [0, 0, 0]);
    }
    default: throw new Error(`Unknown assembly geometry feature: ${feature.type}`);
  }
  return mesh;
}

export function createComponentGeometry(THREE, definition) {
  const group = new THREE.Group();
  group.name = definition.name;
  const soft = /rubber|polyurethane|nitrile|polymer/i.test(definition.material || '');
  const material = new THREE.MeshStandardMaterial({
    color: definition.color || 0x9ca7b1,
    metalness: soft ? .03 : .68,
    roughness: soft ? .78 : .28
  });
  for (const feature of definition.geometry || []) {
    const mesh = createFeature(THREE, feature);
    mesh.name = `${definition.name} ${feature.type}`;
    mesh.material = material.clone();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export function gearDesign(teeth, module, pressureAngleDeg = 20) {
  const {pitchRadius, rootRadius, outerRadius} = gearPoints(teeth, module, pressureAngleDeg);
  return {teeth, module, pressureAngleDeg, pitchDiameter: 2 * pitchRadius, rootDiameter: 2 * rootRadius, outsideDiameter: 2 * outerRadius};
}
