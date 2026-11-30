const AXIS_BY_NAME = {x:[1,0,0], y:[0,1,0], z:[0,0,1]};

export const MECHANICAL_BEHAVIORS = Object.freeze({
  anchored:{constraint:'fixed', motion:'none'},
  'threaded-fastener':{constraint:'guided-axis', motion:'helical-advance'},
  'threaded-shaft':{constraint:'guided-axis', motion:'helical-advance'},
  'axial-shaft':{constraint:'guided-axis', motion:'axial-insertion'},
  'axial-fit':{constraint:'guided-axis', motion:'axial-insertion'},
  'bearing-seat':{constraint:'guided-axis', motion:'guided-seating'},
  'keyed-fit':{constraint:'keyway', motion:'keyed-insertion'},
  'gear-mesh':{constraint:'shaft-axis', motion:'gear-alignment'},
  'spring-seat':{constraint:'spring-axis', motion:'spring-seating'},
  'handle-slide':{constraint:'handle-axis', motion:'handle-insertion'},
  'articulated-fit':{constraint:'authored-path', motion:'guided-seating'}
});

const assemblyRules = {
  'screw-jack': {
    anchors:['base-body'], defaultAxis:[0,0,1],
    exact:{
      'fixed-nut':{behavior:'bearing-seat',axis:[0,0,1],contactIds:['base-body']},
      'power-screw':{behavior:'threaded-shaft',axis:[0,0,1],pitchMm:4,threadLengthMm:130,requiredMates:['fixed-nut'],contactIds:['fixed-nut','base-body'],contactPrefixes:['nut-screw-']},
      'lower-race':{behavior:'bearing-seat',axis:[0,0,1],contactIds:['power-screw']},
      'ball-cage':{behavior:'bearing-seat',axis:[0,0,1],contactIds:['lower-race','power-screw']},
      'upper-race':{behavior:'bearing-seat',axis:[0,0,1],contactIds:['ball-cage','power-screw']},
      'load-pad':{behavior:'axial-fit',axis:[0,0,1],contactIds:['upper-race','power-screw']},
      'handle-rod':{behavior:'handle-slide',axis:[1,0,0],contactIds:['power-screw']},
      'handle-grip-left':{behavior:'handle-slide',axis:[1,0,0],removalAxisSign:-1,contactIds:['handle-rod']},
      'handle-grip-right':{behavior:'handle-slide',axis:[1,0,0],removalAxisSign:1,contactIds:['handle-rod']}
    },
    prefixes:[
      {prefix:'base-bolt-',behavior:'threaded-fastener',axis:[0,0,1],pitchMm:1.5,threadLengthMm:25,requiredMates:['base-body'],contactIds:['base-body']},
      {prefix:'nut-screw-',behavior:'threaded-fastener',axis:[0,0,1],pitchMm:1,threadLengthMm:20,requiredMates:['fixed-nut','base-body'],contactIds:['fixed-nut','base-body']},
      {prefix:'bearing-ball-',behavior:'bearing-seat',axis:[0,0,1],contactIds:['ball-cage','lower-race'],contactPrefixes:['bearing-ball-']}
    ]
  },
  'piston-cylinder': {
    anchors:['barrel'], defaultAxis:[1,0,0],
    exact:{
      barrel:{behavior:'anchored',axis:[1,0,0]},
      piston:{behavior:'axial-shaft',axis:[1,0,0],contactIds:['barrel']},
      'piston-rod':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['piston','barrel']},
      'piston-seal':{behavior:'bearing-seat',axis:[1,0,0],contactIds:['piston']},
      'rod-seal':{behavior:'bearing-seat',axis:[1,0,0],contactIds:['gland','piston-rod']},
      gland:{behavior:'bearing-seat',axis:[1,0,0],contactIds:['front-cover','piston-rod']},
      'front-cover':{behavior:'axial-fit',axis:[1,0,0],contactIds:['barrel','gland']},
      'rear-cover':{behavior:'axial-fit',axis:[1,0,0],contactIds:['barrel']},
      'o-ring-front':{behavior:'bearing-seat',axis:[1,0,0],contactIds:['front-cover','barrel']},
      'o-ring-rear':{behavior:'bearing-seat',axis:[1,0,0],contactIds:['rear-cover','barrel']},
      'piston-cylinder-cartridge':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['barrel']}
    },
    prefixes:[
      {prefix:'tie-nut-',behavior:'threaded-fastener',axis:[1,0,0],pitchMm:1.5,mateTemplate:'tie-rod-{suffix}',contactTemplate:'tie-rod-{suffix}'},
      {prefix:'tie-rod-',behavior:'axial-shaft',axis:[1,0,0],contactIds:['barrel','front-cover','rear-cover']}
    ]
  },
  'universal-joint': {
    anchors:[], defaultAxis:[1,0,0],
    exact:{
      'input-shaft':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['driving-yoke']},
      'output-shaft':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['driven-yoke']},
      'driving-yoke':{behavior:'articulated-fit',axis:[1,0,0],contactIds:['cross-spider']},
      'driven-yoke':{behavior:'articulated-fit',axis:[1,0,0],contactIds:['cross-spider']},
      'cross-spider':{behavior:'articulated-fit',axis:[1,0,0],contactIds:['driving-yoke','driven-yoke']}
    },
    prefixes:[
      {prefix:'bearing-cap-',behavior:'bearing-seat',axis:[1,0,0],contactIds:['driving-yoke','driven-yoke','cross-spider']},
      {prefix:'needle-bearing-',behavior:'bearing-seat',axis:[1,0,0],contactIds:['driving-yoke','driven-yoke','cross-spider']},
      {prefix:'retaining-clip-',behavior:'bearing-seat',axis:[1,0,0],contactIds:['driving-yoke','driven-yoke']},
      {prefix:'flange-bolt-',behavior:'threaded-fastener',axis:[1,0,0],pitchMm:2,requiredMatesBySuffix:{'1':['input-shaft','driving-yoke'],'2':['input-shaft','driving-yoke'],'3':['output-shaft','driven-yoke'],'4':['output-shaft','driven-yoke']}}
    ]
  },
  'flange-coupling': {
    anchors:[], defaultAxis:[1,0,0],
    exact:{
      'driving-shaft':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['driving-flange']},
      'driven-shaft':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['driven-flange']},
      'driving-flange':{behavior:'axial-fit',axis:[1,0,0],contactIds:['driving-shaft','driven-flange']},
      'driven-flange':{behavior:'axial-fit',axis:[1,0,0],contactIds:['driven-shaft','driving-flange']},
      'key-driving':{behavior:'keyed-fit',axis:[1,0,0],requiredMates:['driving-shaft'],contactIds:['driving-shaft','driving-flange']},
      'key-driven':{behavior:'keyed-fit',axis:[1,0,0],requiredMates:['driven-shaft'],contactIds:['driven-shaft','driven-flange']}
    },
    prefixes:[
      {prefix:'bolt-',behavior:'threaded-fastener',axis:[1,0,0],pitchMm:1.5,requiredMates:['driving-flange','driven-flange'],contactIds:['driving-flange','driven-flange']},
      {prefix:'nut-',behavior:'threaded-fastener',axis:[1,0,0],pitchMm:1.5,mateTemplate:'bolt-{suffix}',contactTemplate:'bolt-{suffix}'}
    ]
  },
  'centrifugal-pump': {
    anchors:['pump-base'], defaultAxis:[1,0,0],
    exact:{
      'pump-base':{behavior:'anchored',axis:[0,0,1]},
      'volute-casing':{behavior:'axial-fit',axis:[0,0,1],contactIds:['pump-base','casing-cover']},
      'casing-cover':{behavior:'axial-fit',axis:[1,0,0],requiredMates:['volute-casing'],contactIds:['volute-casing','impeller']},
      impeller:{behavior:'gear-mesh',axis:[1,0,0],requiredMates:['pump-shaft'],contactIds:['volute-casing','casing-cover']},
      'pump-shaft':{behavior:'axial-shaft',axis:[1,0,0],contactIds:['volute-casing','bearing-front','bearing-rear']},
      'shaft-sleeve':{behavior:'axial-fit',axis:[1,0,0],requiredMates:['pump-shaft'],contactIds:['pump-shaft']},
      'mechanical-seal':{behavior:'bearing-seat',axis:[1,0,0],requiredMates:['pump-shaft','shaft-sleeve'],contactIds:['pump-shaft','shaft-sleeve']},
      'bearing-front':{behavior:'bearing-seat',axis:[1,0,0],requiredMates:['pump-shaft'],contactIds:['pump-shaft','bearing-housing']},
      'bearing-rear':{behavior:'bearing-seat',axis:[1,0,0],requiredMates:['pump-shaft'],contactIds:['pump-shaft','bearing-housing']},
      'bearing-housing':{behavior:'axial-fit',axis:[1,0,0],contactIds:['bearing-front','bearing-rear','pump-base']},
      coupling:{behavior:'gear-mesh',axis:[1,0,0],requiredMates:['pump-shaft'],contactIds:['pump-shaft']},
      'suction-flange':{behavior:'axial-fit',axis:[1,0,0],contactIds:['volute-casing']},
      'delivery-flange':{behavior:'axial-fit',axis:[0,0,1],contactIds:['volute-casing']}
    },
    prefixes:[
      {prefix:'pump-bolt-',behavior:'threaded-fastener',pitchMm:1.5,axis:[1,0,0],hostBySuffix:{'1':'pump-base','2':'pump-base','3':'pump-base','4':'pump-base','5':'casing-cover','6':'casing-cover','7':'casing-cover','8':'casing-cover'}}
    ]
  }
};

const vectorFromGeometry = definition => {
  const geometry = definition?.geometry || [];
  const axial = geometry.find(feature => feature.axis && ['thread','cylinder','ring','flange','keyed_shaft','shaft','bearing','gear','spring'].includes(feature.type));
  return AXIS_BY_NAME[axial?.axis] || null;
};

function resolvePattern(id, patterns = []) {
  return patterns.find(pattern => id.startsWith(pattern.prefix)) || null;
}

function resolveMateTemplate(template, suffix) {
  return typeof template === 'string' ? template.replaceAll('{suffix}', suffix) : null;
}

export function resolveComponentInteraction(assemblyId, record, definition, step = null) {
  const config = assemblyRules[assemblyId];
  if (!config) return null;
  const exact = config.exact?.[record.id];
  const pattern = resolvePattern(record.id, config.prefixes);
  const definitionPattern = resolvePattern(record.definitionId || '', config.definitionPrefixes);
  const selected = exact || pattern || definitionPattern || {};
  const suffix = pattern ? record.id.slice(pattern.prefix.length) : '';
  const host = pattern?.hostBySuffix?.[suffix];
  const specificMate = pattern?.mateTemplateBySuffix?.[suffix];
  const specificMates = pattern?.requiredMatesBySuffix?.[suffix];
  const templateMate = resolveMateTemplate(pattern?.mateTemplate, suffix);
  const requiredMates = selected.requiredMates || specificMates || (host ? [host] : specificMate ? [specificMate] : templateMate ? [templateMate] : []);
  const geometryThread = (definition?.geometry || []).find(feature => feature.type === 'thread' && Number.isFinite(feature.pitch));
  const axialFeature=(definition?.geometry||[]).find(feature=>Number.isFinite(feature.length)&&['thread','cylinder','shaft','keyed_shaft','spring'].includes(feature.type));
  const pitchMm = selected.pitchMm || record.threadProfile?.pitchMm || geometryThread?.pitch || null;
  const threadLengthMm=selected.threadLengthMm||record.threadProfile?.threadLengthMm||geometryThread?.length||null;
  const behavior = selected.behavior || (config.anchors?.includes(record.id) ? 'anchored' : 'axial-fit');
  const profile = MECHANICAL_BEHAVIORS[behavior];
  if (!profile) throw new Error(`Unknown mechanical behavior ${behavior} for ${assemblyId}/${record.id}`);
  if (profile.motion === 'helical-advance' && !(pitchMm > 0)) throw new Error(`Thread pitch is missing for ${assemblyId}/${record.id}`);
  const contactIds = selected.contactIds || pattern?.contactIds || definitionPattern?.contactIds || [];
  const parentMate = record.parentId && record.parentId !== record.id ? [record.parentId] : [];
  const sequenceMates = step?.requiresPresent || [];
  return {
    assemblyId, occurrenceId:record.id, definitionId:record.definitionId || null,
    behavior, constraint:profile.constraint, motion:profile.motion,
    axisLocal:selected.axis || vectorFromGeometry(definition) || config.defaultAxis || [0,0,1],
    pitchMm, threadLengthMm:threadLengthMm||(profile.motion==='helical-advance'?axialFeature?.length||null:null),
    engagementLengthMm:selected.engagementLengthMm||(profile.motion==='helical-advance'?(threadLengthMm||axialFeature?.length||Math.max(3*pitchMm,6)):6),
    threadHand:selected.threadHand || record.threadProfile?.hand || 'right',
    requiredMateIds:[...new Set(requiredMates)],
    contactIds:[...new Set([...contactIds,...requiredMates,...parentMate,...sequenceMates])],
    contactPrefixes:selected.contactPrefixes||pattern?.contactPrefixes||[],
    dependencyIds:[...new Set(sequenceMates)],
    removalAxisSign:selected.removalAxisSign ?? -1,
    insertionSign:1
  };
}

export function buildConstrainedPath(start, target, axis, engagementLength = 6) {
  const subtract=(a,b)=>a.map((value,index)=>value-b[index]);
  const addScaled=(a,b,scale)=>a.map((value,index)=>value+b[index]*scale);
  const dot=(a,b)=>a.reduce((sum,value,index)=>sum+value*b[index],0);
  const length=a=>Math.hypot(...a);
  const normalized=a=>{const size=length(a);return size>1e-8?a.map(value=>value/size):[0,0,1]};
  const movement=subtract(target,start);
  const axisUnit=normalized(axis);
  const signedAxial=dot(movement,axisUnit);
  const directionSign=Math.abs(signedAxial)>1e-6&&signedAxial<0?-1:1;
  const insertionAxis=axisUnit.map(value=>value*directionSign);
  const existingAxial=Math.abs(signedAxial);
  const usableEngagement=Math.max(.5,Number.isFinite(engagementLength)?engagementLength:6);
  const axialDistance=existingAxial>.05?Math.min(existingAxial,usableEngagement):usableEngagement;
  const staging=addScaled(target,insertionAxis,-axialDistance);
  const segments=[];
  const approach=subtract(staging,start);
  if (length(approach)>.05) segments.push({kind:'approach',from:start.slice(),to:staging,axis:normalized(approach),length:length(approach)});
  const insertion=subtract(target,staging);
  if (length(insertion)>.05) segments.push({kind:'engagement',from:staging,to:target.slice(),axis:insertionAxis,length:length(insertion)});
  if (!segments.length) segments.push({kind:'engagement',from:start.slice(),to:target.slice(),axis:insertionAxis,length:0});
  return {segments,target:target.slice(),axis:insertionAxis};
}

export function reverseConstrainedPath(path, target) {
  const segments=[...path.segments].reverse().map(segment=>({
    ...segment,from:segment.to.slice(),to:segment.from.slice(),axis:segment.axis.map(value=>-value)
  }));
  return {...path,segments,target:target.slice()};
}

export function buildRemovalPath(start, target, axis, removalAxisSign = -1, engagementLength = 6) {
  const magnitude=Math.hypot(...axis);
  const axisUnit=magnitude>1e-8?axis.map(value=>value/magnitude):[0,0,1];
  const movement=target.map((value,index)=>value-start[index]);
  const axialDistance=movement.reduce((sum,value,index)=>sum+value*axisUnit[index],0);
  const removalSign=Math.abs(axialDistance)>.05?Math.sign(axialDistance):(removalAxisSign<0?-1:1);
  const removalAxis=axisUnit.map(value=>removalSign*value);
  const usableEngagement=Math.max(.5,Number.isFinite(engagementLength)?engagementLength:6);
  const axialTravel=Math.min(Math.abs(axialDistance)>.05?Math.abs(axialDistance):usableEngagement,usableEngagement);
  const staging=start.map((value,index)=>value+removalAxis[index]*axialTravel);
  const segments=[];
  if (axialTravel>.05) segments.push({kind:'engagement',from:start.slice(),to:staging,axis:removalAxis,length:axialTravel});
  const clearance=target.map((value,index)=>value-staging[index]);
  const clearanceLength=Math.hypot(...clearance);
  if (clearanceLength>.05) segments.push({kind:'approach',from:staging,to:target.slice(),axis:clearance.map(value=>value/clearanceLength),length:clearanceLength});
  if (!segments.length) segments.push({kind:'engagement',from:start.slice(),to:target.slice(),axis:removalAxis,length:0});
  return {segments,target:target.slice(),axis:removalAxis};
}

export function projectPointToPath(point, segments) {
  if (!segments?.length) return null;
  let best = null;
  let distanceBefore = 0;
  for (const segment of segments) {
    const direction = segment.to.map((value,index)=>value-segment.from[index]);
    const lengthSquared = direction.reduce((sum,value)=>sum+value*value,0);
    const relative = point.map((value,index)=>value-segment.from[index]);
    const t = lengthSquared > 1e-10
      ? Math.max(0,Math.min(1,relative.reduce((sum,value,index)=>sum+value*direction[index],0)/lengthSquared))
      : 0;
    const position = segment.from.map((value,index)=>value+direction[index]*t);
    const distance = Math.hypot(...point.map((value,index)=>value-position[index]));
    const along = distanceBefore + Math.sqrt(lengthSquared)*t;
    if (!best || distance < best.distance) best = {position, distance, along, segment, segmentIndex:segments.indexOf(segment)};
    distanceBefore += Math.sqrt(lengthSquared);
  }
  return best;
}

export function threadMotionForTravel(distanceMm, pitchMm, hand = 'right') {
  if (!(pitchMm > 0) || !Number.isFinite(distanceMm)) return {turns:0,angleRadians:0};
  const signedTurns=distanceMm/pitchMm;
  const handSign=hand==='left'?-1:1;
  return {turns:Math.abs(signedTurns),angleRadians:handSign*signedTurns*Math.PI*2};
}

export function getAssemblyInteractionConfig(assemblyId) { return assemblyRules[assemblyId] || null; }

export function auditAssemblyInteractions(assemblyId, records, definitions = []) {
  const definitionMap = new Map(definitions.map(definition=>[definition.id,definition]));
  const ids = new Set(records.map(record=>record.id));
  const errors=[];
  const interactions=[];
  for (const record of records) {
    try {
      const interaction=resolveComponentInteraction(assemblyId,record,definitionMap.get(record.definitionId));
      if (!interaction) { errors.push(`${record.id}: no assembly interaction configuration`); continue; }
      for (const mateId of interaction.requiredMateIds) if (!ids.has(mateId)) errors.push(`${record.id}: unknown required mate ${mateId}`);
      interactions.push(interaction);
    } catch (error) { errors.push(error.message); }
  }
  return {assemblyId,occurrenceCount:records.length,interactionCount:interactions.length,errors,interactions};
}
