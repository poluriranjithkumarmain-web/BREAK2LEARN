import {createComponentGeometry} from './geometry.js';
import {createMechanicalController} from './kinematics.js';

export function buildAssemblyFromSpec(THREE, spec) {
  const root = new THREE.Group();
  root.name = spec.title;
  root.userData.assemblyId = spec.id;
  root.userData.units = spec.units || 'mm';
  const definitions = new Map(spec.definitions.map(definition => [definition.id, definition]));
  const groups = new Map();
  const records = [];
  for (const occurrence of spec.occurrences) {
    const definition = definitions.get(occurrence.definitionId);
    if (!definition) throw new Error(`Missing definition ${occurrence.definitionId} for ${occurrence.id}`);
    const object = new THREE.Group();
    object.name = occurrence.name || definition.name;
    object.userData.break2learnComponentId = occurrence.id;
    object.userData.definitionId = definition.id;
    object.position.fromArray(occurrence.position || [0, 0, 0]);
    if (occurrence.rotation) object.rotation.set(...occurrence.rotation);
    object.add(createComponentGeometry(THREE, definition));
    root.add(object);
    groups.set(occurrence.id, object);
    const exploded = occurrence.explodedPosition || (occurrence.explode || [0, 0, 0]).map((offset, index) => offset + (occurrence.position || [0, 0, 0])[index]);
    records.push({
      id: occurrence.id,
      name: occurrence.name || definition.name,
      description: definition.description,
      category: definition.category,
      material: definition.material,
      definitionId: definition.id,
      parentId: occurrence.parentId || null,
      quantity: occurrence.quantity || 1,
      object,
      explodedPosition: new THREE.Vector3(...exploded),
      targetPosition: new THREE.Vector3(...(occurrence.position || [0, 0, 0])),
      baseVisible: true
    });
  }
  const controller = createMechanicalController(THREE, spec, records);
  const hierarchyNodes = (spec.hierarchy || []).map(node => ({...node}));
  const assemblyJson = {
    schemaVersion: 1,
    id: spec.id,
    title: spec.title,
    units: spec.units || 'mm',
    overallDimensions: spec.overallDimensions,
    definitions: spec.definitions,
    occurrences: spec.occurrences.map(occurrence => ({...occurrence})),
    bom: spec.bom,
    hierarchy: hierarchyNodes,
    assemblySequence: spec.assemblySequence,
    engineeringNotes: spec.engineeringNotes || []
  };
  const explodedJson = {
    id: spec.id,
    configuration: 'exploded',
    units: spec.units || 'mm',
    placements: spec.occurrences.map(occurrence => ({
      id: occurrence.id,
      position: occurrence.explodedPosition || (occurrence.explode || [0, 0, 0]).map((offset, index) => offset + (occurrence.position || [0, 0, 0])[index]),
      rotation: occurrence.rotation || [0, 0, 0]
    }))
  };
  return {root, records, definitions: spec.definitions, hierarchyNodes, controller, spec, assemblyJson, explodedJson, groups};
}

export async function fetchAssemblySpec(id) {
  const response = await fetch(new URL(`../specs/${id}.json?v=20261118-axis-aware-explode`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load assembly specification ${id}: HTTP ${response.status}`);
  return response.json();
}
