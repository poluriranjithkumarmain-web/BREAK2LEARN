function axisVector(THREE, axis) {
  return new THREE.Vector3(...(axis || [0, 0, 1])).normalize();
}

export function createMechanicalController(THREE, spec, records) {
  const motion = spec.motion;
  if (!motion) return null;
  const byId = new Map(records.map(record => [record.id, record]));
  const initial = new Map(records.map(record => [record.id, {
    position: record.object.position.clone(),
    quaternion: record.object.quaternion.clone()
  }]));
  const vector = axisVector(THREE, motion.axis);
  let value = motion.initial || 0;

  const restore = id => {
    const record = byId.get(id), saved = initial.get(id);
    if (record && saved) {
      record.object.position.copy(saved.position);
      record.object.quaternion.copy(saved.quaternion);
    }
  };
  const rotateIds = (ids, radians, axis = vector) => {
    const q = new THREE.Quaternion().setFromAxisAngle(axis, radians);
    for (const id of ids || []) {
      const record = byId.get(id), saved = initial.get(id);
      if (record && saved) record.object.quaternion.copy(saved.quaternion).multiply(q);
    }
  };
  const moveIds = (ids, amount, axis = vector) => {
    for (const id of ids || []) {
      const record = byId.get(id), saved = initial.get(id);
      if (record && saved) record.object.position.copy(saved.position).addScaledVector(axis, amount);
    }
  };
  const set = next => {
    const min = motion.min ?? 0, max = motion.max ?? 360;
    value = Math.max(min, Math.min(max, Number(next) || 0));
    const radians = value * Math.PI / 180;
    switch (motion.type) {
      case 'linear':
        moveIds(motion.movingIds, value, vector);
        break;
      case 'rotate':
        for (const id of motion.rotatingIds || []) restore(id);
        rotateIds(motion.rotatingIds, radians, vector);
        for (const id of motion.orbitingIds || []) {
          const record = byId.get(id), saved = initial.get(id);
          if (record && saved) record.object.position.copy(saved.position).applyAxisAngle(vector, radians);
        }
        break;
      case 'universal-joint': {
        const beta = (motion.bendDeg || 0) * Math.PI / 180;
        const output = Math.atan2(Math.cos(beta) * Math.sin(radians), Math.cos(radians));
        for (const id of motion.inputIds || []) restore(id);
        for (const id of motion.outputIds || []) restore(id);
        for (const id of motion.spiderIds || []) restore(id);
        rotateIds(motion.inputIds, radians, axisVector(THREE, motion.inputAxis || [1, 0, 0]));
        rotateIds(motion.outputIds, output, axisVector(THREE, motion.outputAxis || [1, 0, 0]));
        rotateIds(motion.spiderIds, radians, axisVector(THREE, motion.inputAxis || [1, 0, 0]));
        break;
      }
      case 'engine': {
        const theta = radians;
        const crankR = motion.crankRadius;
        const rodL = motion.connectingRodLength;
        const crankY = crankR * Math.sin(theta);
        const crankZ = crankR * Math.cos(theta);
        const pinZ = crankZ + Math.sqrt(Math.max(0, rodL * rodL - crankY * crankY));
        const tdc = crankR + rodL;
        const pistonDrop = tdc - pinZ;
        moveIds(motion.pistonIds, -pistonDrop, axisVector(THREE, [0, 0, 1]));
        for (const id of motion.crankshaftIds || []) restore(id);
        rotateIds(motion.crankshaftIds, theta, axisVector(THREE, [1, 0, 0]));
        for (const id of motion.flywheelIds || []) restore(id);
        rotateIds(motion.flywheelIds, theta, axisVector(THREE, [1, 0, 0]));
        for (const id of motion.crankDiscIds || []) restore(id);
        rotateIds(motion.crankDiscIds, theta, axisVector(THREE, [1, 0, 0]));
        for (const id of motion.rodIds || []) {
          restore(id);
          const record = byId.get(id), saved = initial.get(id);
          if (!record || !saved) continue;
          const center = new THREE.Vector3(...(motion.crankCenter || [0, 0, 0]));
          const crankPin = center.clone().add(new THREE.Vector3(0, crankY, crankZ));
          const pistonPin = center.clone().add(new THREE.Vector3(0, 0, pinZ));
          const direction = pistonPin.clone().sub(crankPin).normalize();
          record.object.position.copy(crankPin.add(pistonPin).multiplyScalar(.5));
          const align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
          record.object.quaternion.copy(align);
        }
        for (const id of motion.gudgeonIds || []) moveIds([id], -pistonDrop, axisVector(THREE, [0, 0, 1]));
        const cycle = ((value % 720) + 720) % 720;
        const lift = (start, end, phase) => {
          if (phase < start || phase > end) return 0;
          return (motion.valveLift || 8) * Math.sin(Math.PI * (phase - start) / (end - start));
        };
        const intakeLift = lift(15, 170, cycle);
        const exhaustLift = lift(555, 710, cycle);
        moveIds(motion.intakeValveIds, -intakeLift, axisVector(THREE, [0, 0, 1]));
        moveIds(motion.intakeSpringIds, -intakeLift, axisVector(THREE, [0, 0, 1]));
        moveIds(motion.exhaustValveIds, -exhaustLift, axisVector(THREE, [0, 0, 1]));
        moveIds(motion.exhaustSpringIds, -exhaustLift, axisVector(THREE, [0, 0, 1]));
        for (const id of motion.camshaftIds || []) restore(id);
        rotateIds(motion.camshaftIds, radians / 2, axisVector(THREE, [1, 0, 0]));
        for (const id of [...(motion.intakeRockerIds || []), ...(motion.exhaustRockerIds || [])]) {
          restore(id);
          const record = byId.get(id), saved = initial.get(id);
          if (!record || !saved) continue;
          const valveLift = id.includes('intake') ? intakeLift : exhaustLift;
          record.object.rotation.y = valveLift / 30;
        }
        moveIds(motion.intakePushrodIds, intakeLift, axisVector(THREE, [0, 0, 1]));
        moveIds(motion.exhaustPushrodIds, exhaustLift, axisVector(THREE, [0, 0, 1]));
        break;
      }
      case 'gearbox':
        for (const id of motion.inputIds || []) restore(id);
        for (const id of motion.intermediateIds || []) restore(id);
        for (const id of motion.outputIds || []) restore(id);
        rotateIds(motion.inputIds, radians, axisVector(THREE, [0, 0, 1]));
        rotateIds(motion.intermediateIds, -radians / (motion.firstRatio || 3), axisVector(THREE, [0, 0, 1]));
        rotateIds(motion.outputIds, radians / (motion.overallRatio || 9), axisVector(THREE, [0, 0, 1]));
        break;
      case 'pump':
        for (const id of motion.rotatingIds || []) restore(id);
        rotateIds(motion.rotatingIds, radians, axisVector(THREE, motion.axis || [1, 0, 0]));
        break;
      default: throw new Error(`Unsupported mechanism controller: ${motion.type}`);
    }
    return {value, min, max, unit: motion.unit || 'deg', label: motion.label || spec.title};
  };
  const controller = {
    get value() { return value; },
    min: motion.min ?? 0,
    max: motion.max ?? 360,
    step: motion.step ?? 5,
    unit: motion.unit || (motion.type === 'linear' ? 'mm' : 'deg'),
    label: motion.label || spec.title,
    set,
    advance(amount = controller.step) { return set(value + amount); },
    reset() { set(motion.initial || 0); }
  };
  set(value);
  return controller;
}
