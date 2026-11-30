export const ASSEMBLY_LIBRARY = [
  {id: 'screw-jack', title: 'Screw Jack', existing: true, dimensions: '140 × 120 mm base · Tr20 × 4 · 40 mm travel'},
  {id: 'piston-cylinder', title: 'Double-Acting Piston-Cylinder', dimensions: '80 × 80 mm caps · 200 mm stroke'},
  {id: 'universal-joint', title: 'Universal Joint', dimensions: 'Ø20 mm shafts · 200 mm overall'},
  {id: 'flange-coupling', title: 'Flange Coupling', dimensions: 'Ø120 mm flanges · Ø30 mm shafts'},
  {id: 'centrifugal-pump', title: 'Centrifugal Pump', dimensions: 'Ø50 mm suction · Ø40 mm delivery · Ø150 mm impeller'}
];

export const ASSEMBLY_BY_ID = new Map(ASSEMBLY_LIBRARY.map(item => [item.id, item]));
