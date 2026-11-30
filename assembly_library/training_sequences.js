const step = (title, componentIds, instruction, why, requiresPresent = []) => ({
  title, componentIds, instruction, why, requiresPresent
});
const numbered = (prefix, count) => Array.from({length:count}, (_, index) => `${prefix}-${index + 1}`);
const balls = ['bearing-ball-set'];

export function getDisassemblySelectionDecision(activeStep, componentId, removedIds, isPresent = () => true) {
  if (!activeStep) return {allowed:false,reason:'complete',expectedIds:[],blockingIds:[]};
  if (removedIds.has(componentId)) return {allowed:false,reason:'already-removed',expectedIds:[],blockingIds:[]};
  if (!activeStep.componentIds.includes(componentId)) {
    return {allowed:false,reason:'wrong-step',expectedIds:activeStep.componentIds.filter(id=>!removedIds.has(id)),blockingIds:[]};
  }
  const blockingIds=(activeStep.requiresPresent||[]).filter(id=>!isPresent(id));
  if (blockingIds.length) return {allowed:false,reason:'dependencies-removed',expectedIds:activeStep.componentIds.filter(id=>!removedIds.has(id)),blockingIds};
  return {allowed:true,reason:'',expectedIds:[],blockingIds:[]};
}

export function isTrainingStepComplete(activeStep, completedIds) {
  return Boolean(activeStep?.componentIds?.length && activeStep.componentIds.every(id=>completedIds.has(id)));
}

// In Practice, locked parts must not mask an eligible occurrence farther along
// the same cursor ray. Keep the nearest registered hit as the rejection target
// when the ray contains no eligible occurrence, so the normal dependency guard
// can still explain why that part is blocked.
export function chooseRaycastOccurrenceCandidate(candidates, isEligible, mode = 'learn') {
  if (!candidates?.length) return null;
  if (mode === 'practice') return candidates.find(candidate=>isEligible(candidate.id)) || candidates[0];
  return candidates[0];
}

// These are authored mechanical dependencies. They intentionally do not use BOM row order.
export const ASSEMBLY_TRAINING = {
  'screw-jack': {
    anchors: ['base-body'], toleranceMm: 2,
    assembly: [
      step('Set the base and body datum', ['base-body'], 'Keep the cast base and body fixed as the assembly reference.', 'All mounting, nut and screw relationships locate from this stable body.'),
      step('Secure the base', numbered('base-bolt', 4), 'Install the four M10 mounting bolts through the base.', 'The bolts retain the body on its foundation.'),
      step('Seat the fixed nut', ['fixed-nut'], 'Place the bronze fixed nut on the body boss.', 'The nut supports and guides the power screw.'),
      step('Retain the fixed nut', numbered('nut-screw', 4), 'Install the four M6 retaining screws.', 'These screws keep the fixed nut seated on the boss.'),
      step('Insert the power screw', ['power-screw'], 'Engage the Tr20 × 4 power screw through the fixed nut.', 'The screw depends on the nut threads and carries the thrust bearing.'),
      step('Fit the lower thrust race', ['lower-race'], 'Seat the lower race against the screw collar.', 'The lower race forms the bearing seat for the cage and balls.'),
      step('Position the bearing cage', ['ball-cage'], 'Center the cage on the lower race around the screw collar.', 'The cage locates and spaces each ball around the thrust bearing.'),
      step('Load the ten bearing balls', balls, 'Move the grouped bearing balls into the cage pockets.', 'All ten visible balls are handled as one selectable part.'),
      step('Close the thrust bearing', ['upper-race'], 'Fit the upper race over the bearing cage.', 'The upper race retains the balls and transfers load to the pad.'),
      step('Fit the load pad', ['load-pad'], 'Seat the load pad on the smooth screw end.', 'The pad rests on the upper race and receives the lifted load.'),
      step('Install the handle rod', ['handle-rod'], 'Pass the rod through the screw cross-hole.', 'The rod provides the lever used to turn the power screw.'),
      step('Fit both handle grips', ['handle-grip-left', 'handle-grip-right'], 'Fit a grip to each end of the handle rod.', 'The grips cover the rod ends and provide safe hand contact.')
    ],
    disassembly: [
      step('Remove both handle grips', ['handle-grip-left', 'handle-grip-right'], 'Slide both grips off the ends of the handle rod.', 'The grips cap the rod ends and must come off before the rod can pass through the screw.', ['handle-rod']),
      step('Withdraw the handle rod', ['handle-rod'], 'Slide the handle rod out of the screw cross-hole.', 'The rod crosses the screw and obstructs removal of the load pad.', ['power-screw', 'load-pad']),
      step('Lift off the load pad', ['load-pad'], 'Lift the pad off the smooth screw end.', 'The pad retains the upper race from above.', ['power-screw', 'upper-race']),
      step('Remove the upper thrust race', ['upper-race'], 'Lift the upper race away from the bearing cage.', 'The upper race closes the ball track and must be removed before the cage and balls.', ['ball-cage', ...balls, 'lower-race']),
      step('Collect the ten bearing balls', balls, 'Lift the complete bearing-ball set out of the cage.', 'The upper race is clear; the cage and lower race still support the grouped ball set.', ['ball-cage', 'lower-race', 'power-screw']),
      step('Lift out the bearing cage', ['ball-cage'], 'Remove the empty cage from the lower race.', 'The cage is free after every ball has been removed.', ['lower-race', 'power-screw']),
      step('Remove the lower thrust race', ['lower-race'], 'Lift the lower race off the screw collar.', 'The lower race rests on the collar and must be clear before the screw can be withdrawn.', ['power-screw', 'fixed-nut']),
      step('Withdraw the power screw', ['power-screw'], 'Unscrew and withdraw the power screw through the fixed nut.', 'The fixed nut still retains the screw until the screw is fully withdrawn.', ['fixed-nut', 'base-body']),
      step('Remove the four M6 nut screws', numbered('nut-screw', 4), 'Remove all four retaining screws from the fixed nut.', 'The screws retain the nut on the body boss.', ['fixed-nut', 'base-body']),
      step('Lift out the fixed nut', ['fixed-nut'], 'Lift the bronze nut from the body boss.', 'It is free only after its retaining screws and the power screw are removed.', ['base-body']),
      step('Remove the four M10 mounting bolts', numbered('base-bolt', 4), 'Remove the four mounting bolts. Leave the base and body as the stable reference.', 'The bolts retain the assembly on its foundation; the base/body are one modeled component.', ['base-body'])
    ]
  },
  'piston-cylinder': {
    anchors: ['barrel'], toleranceMm: 2,
    assembly: [
      step('Set the cylinder barrel', ['barrel'], 'Keep the barrel as the stable reference for the cylinder assembly.', 'The barrel bore locates the piston and both end covers.'),
      step('Fit the rear O-ring', ['o-ring-rear'], 'Seat the rear O-ring in its cover groove.', 'The seal must be in its groove before the rear cover closes the bore.'),
      step('Install the rear cover', ['rear-cover'], 'Fit the rear end cover to the barrel.', 'The rear cover closes and retains the stationary end of the barrel.'),
      step('Prepare and install the piston cartridge', ['piston-seal', 'piston', 'piston-rod'], 'Fit the seal in the piston groove, connect the rod, then slide the cartridge into the barrel.', 'The seal, piston and rod form one cartridge; the rod must pass through the gland and front cover.'),
      step('Fit the rod seal and gland', ['rod-seal', 'gland'], 'Seat the rod seal, then fit the gland around the rod.', 'The seal prevents leakage; the gland retains the seal at the rod opening.'),
      step('Fit the front O-ring', ['o-ring-front'], 'Seat the front O-ring in the cover groove.', 'The O-ring seals the front cover to the barrel.'),
      step('Close the cylinder', ['front-cover'], 'Fit the front cover over the rod and gland.', 'The cover closes the barrel and retains the gland.'),
      step('Install the four tie rods', numbered('tie-rod', 4), 'Pass the four tie rods through the cover holes.', 'The rods clamp both end covers to the barrel.'),
      step('Tighten the four tie-rod nuts', numbered('tie-nut', 4), 'Install the four M10 nuts on the tie rods.', 'The nuts preload the tie rods and retain both covers.')
    ],
    disassembly: [
      step('Remove the four tie-rod nuts', numbered('tie-nut', 4), 'Remove all four M10 retaining nuts.', 'The nuts preload the rods that retain both end covers.', numbered('tie-rod', 4)),
      step('Withdraw the four tie rods', numbered('tie-rod', 4), 'Pull the tie rods clear of both end covers.', 'The rods physically retain the end covers and must be removed before either cover.', ['front-cover', 'rear-cover', 'barrel']),
      step('Remove the front cover', ['front-cover'], 'Lift the front cover clear of the rod and gland.', 'The cover retains the gland and blocks access to the piston assembly.', ['gland', 'rod-seal', 'piston-rod', 'piston']),
      step('Remove the front O-ring', ['o-ring-front'], 'Lift the O-ring from its groove.', 'The ring seals the removed front cover to the barrel.', ['barrel']),
      step('Release the gland and rod seal', ['gland', 'rod-seal'], 'Remove the gland, then lift out the rod seal.', 'The gland retains the seal around the rod.', ['piston-rod', 'piston', 'barrel']),
      step('Withdraw the piston cartridge', ['piston-rod', 'piston', 'piston-seal'], 'Disconnect the rod, withdraw the piston, then remove its seal from the groove.', 'The rod, piston and seal leave through the open front end as one service operation.', ['barrel']),
      step('Remove the rear cover and O-ring', ['rear-cover', 'o-ring-rear'], 'Lift off the rear cover and remove its O-ring.', 'The rear cover closes the opposite end of the barrel; the barrel remains the stable reference.', ['barrel'])
    ]
  },
  'universal-joint': {
    anchors: [], toleranceMm: 2,
    assembly: [
      step('Position the cross spider', ['cross-spider'], 'Place the cross spider at the center of the joint.', 'Its four journals connect the two yokes.'),
      step('Fit both yokes around the spider', ['driving-yoke', 'driven-yoke'], 'Align each yoke ear with a pair of spider journals.', 'The yokes must surround the cross before their bearing caps can be fitted.'),
      step('Load the four needle-bearing sets', numbered('needle-bearing', 4), 'Place a needle-bearing set around each spider journal inside the yoke ears.', 'The rollers support the journals inside the bearing caps.'),
      step('Fit the four bearing caps', numbered('bearing-cap', 4), 'Seat one cap over each needle-bearing set.', 'Each cap locates a bearing in a yoke ear.'),
      step('Retain the bearing caps', numbered('retaining-clip', 4), 'Install a retaining clip at each cap.', 'The clips prevent the caps from sliding out of the yoke ears.'),
      step('Attach the input and output shafts', ['input-shaft', 'output-shaft'], 'Align each shaft flange with its matching yoke flange.', 'The shafts deliver torque into and out of the universal joint.'),
      step('Secure the flange joints', numbered('flange-bolt', 4), 'Fit the four flange bolts to secure the shaft connections.', 'The bolts retain the shaft flanges after the yokes and shafts are aligned.')
    ],
    disassembly: [
      step('Release the four flange bolts', numbered('flange-bolt', 4), 'Remove the four flange bolts from the shaft connections.', 'The bolts retain the shaft flanges and must be released before the shafts separate.', ['input-shaft', 'output-shaft', 'driving-yoke', 'driven-yoke']),
      step('Separate both shafts from the yokes', ['input-shaft', 'output-shaft'], 'Withdraw the input and output shafts from their yoke flanges.', 'The shafts are bolted to the yokes and must be released before the bearing caps are serviced.', ['driving-yoke', 'driven-yoke']),
      step('Remove the four retaining clips', numbered('retaining-clip', 4), 'Release all four clips from the yoke ears.', 'Each clip retains a bearing cap and must be removed before its cap.', numbered('bearing-cap', 4)),
      step('Remove the four bearing caps', numbered('bearing-cap', 4), 'Withdraw the four caps from the yoke ears.', 'The caps enclose the needle bearings around the spider journals.', numbered('needle-bearing', 4)),
      step('Collect the four needle-bearing sets', numbered('needle-bearing', 4), 'Remove and account for all four needle-bearing sets.', 'The bearings are exposed after their caps are removed.', ['driving-yoke', 'driven-yoke', 'cross-spider']),
      step('Remove both yokes', ['driving-yoke', 'driven-yoke'], 'Lift the yokes clear of the spider journals.', 'The yokes can leave only after their caps and needle bearings have been removed.', ['cross-spider']),
      step('Remove the cross spider', ['cross-spider'], 'Withdraw the cross spider after both yokes are clear.', 'The spider is the final joint-center component.')
    ]
  },
  'flange-coupling': {
    anchors: [], toleranceMm: 2,
    assembly: [
      step('Position the driving shaft', ['driving-shaft'], 'Place the driving shaft on the shaft axis.', 'The shaft is the datum for its key and driving flange.'),
      step('Fit the driving key', ['key-driving'], 'Seat the driving key in the shaft keyway.', 'The key transmits torque between the shaft and flange.'),
      step('Fit the driving flange', ['driving-flange'], 'Slide the driving flange over the keyed shaft.', 'The flange hub is located and driven by the shaft key.'),
      step('Position the driven shaft', ['driven-shaft'], 'Align the driven shaft with the driving shaft.', 'The two shaft axes must align before joining the flanges.'),
      step('Fit the driven key', ['key-driven'], 'Seat the driven key in its shaft keyway.', 'The key transmits torque into the driven shaft.'),
      step('Fit the driven flange', ['driven-flange'], 'Slide the driven flange over the driven shaft.', 'The flange faces must meet concentrically.'),
      step('Install the four coupling bolts', numbered('bolt', 4), 'Pass the four M10 bolts through the flange pattern.', 'The bolts clamp the flange faces together.'),
      step('Tighten the four coupling nuts', numbered('nut', 4), 'Install the four M10 nuts on the bolts.', 'The nuts retain the clamped flanges.')
    ],
    disassembly: [
      step('Remove the four coupling nuts', numbered('nut', 4), 'Remove the four M10 nuts.', 'The nuts retain the flange bolts.', numbered('bolt', 4)),
      step('Withdraw the four coupling bolts', numbered('bolt', 4), 'Pull the four bolts clear of both flanges.', 'Both flange faces must be released before they can separate.', ['driving-flange', 'driven-flange']),
      step('Separate the driven flange', ['driven-flange'], 'Pull the driven flange away from the driving flange.', 'The flange pair is no longer clamped after bolt removal.', ['key-driven', 'driven-shaft']),
      step('Remove the driven key', ['key-driven'], 'Lift the key from the driven shaft keyway.', 'The key locks the flange hub to its shaft.', ['driven-shaft']),
      step('Withdraw the driven shaft', ['driven-shaft'], 'Withdraw the driven shaft from the separated hub.', 'The shaft cannot pass through the hub while its key is installed.'),
      step('Separate the driving flange', ['driving-flange'], 'Pull the driving flange from the shaft.', 'The flange is free after the coupling bolts are removed.', ['key-driving', 'driving-shaft']),
      step('Remove the driving key', ['key-driving'], 'Lift the key from the driving shaft keyway.', 'The key locks the flange hub to its shaft.', ['driving-shaft']),
      step('Withdraw the driving shaft', ['driving-shaft'], 'Withdraw the driving shaft from the separated flange.', 'The shaft is free after its key and flange are removed.')
    ]
  },
  'centrifugal-pump': {
    anchors: ['pump-base'], toleranceMm: 2,
    assembly: [
      step('Set the pump base', ['pump-base'], 'Keep the pump base as the stable reference.', 'The casing and drive supports attach to this foundation.'),
      step('Mount the volute casing', ['volute-casing'], 'Seat the volute casing on the pump base.', 'The volute collects flow from the impeller.'),
      step('Insert the pump shaft', ['pump-shaft'], 'Install the pump shaft through the casing support.', 'The shaft transmits drive torque to the impeller.'),
      step('Fit the impeller', ['impeller'], 'Attach the impeller to the pump shaft inside the volute.', 'The impeller accelerates fluid and must be installed before the casing cover closes.'),
      step('Close the casing', ['casing-cover'], 'Fit the casing cover over the impeller.', 'The cover closes the volute and retains the impeller in its chamber.'),
      step('Secure the casing cover', ['pump-bolt-5', 'pump-bolt-6', 'pump-bolt-7', 'pump-bolt-8'], 'Install the four bolts around the volute cover.', 'These fasteners clamp the casing cover to the volute before the drive is fitted.'),
      step('Fit the shaft sleeve', ['shaft-sleeve'], 'Slide the protective sleeve over the pump shaft at the casing exit.', 'The sleeve provides the running surface beneath the mechanical seal.'),
      step('Fit the mechanical seal', ['mechanical-seal'], 'Install the seal around the sleeved shaft.', 'The seal limits leakage where the shaft exits the casing.'),
      step('Fit the shaft bearings', ['bearing-front', 'bearing-rear'], 'Install the front and rear bearings on the shaft.', 'The bearings support the rotating shaft outside the casing.'),
      step('Install the bearing housing', ['bearing-housing'], 'Close the bearing housing around the shaft supports.', 'The housing retains and aligns both bearings.'),
      step('Connect the drive and flow ports', ['coupling', 'suction-flange', 'delivery-flange'], 'Connect the coupling and fit both inlet and outlet flanges.', 'The coupling drives the shaft; the flanges connect the flow path.'),
      step('Anchor the pump base', ['pump-bolt-1', 'pump-bolt-2', 'pump-bolt-3', 'pump-bolt-4'], 'Install the four mounting bolts through the pump feet.', 'The foot bolts secure the completed pump to its foundation.')
    ],
    disassembly: [
      step('Release the pump foot bolts', ['pump-bolt-1', 'pump-bolt-2', 'pump-bolt-3', 'pump-bolt-4'], 'Remove the four mounting bolts through the pump feet.', 'The pump must be released from its foundation before the drive and piping are disconnected.', ['pump-base']),
      step('Release the drive and flow connections', ['coupling', 'suction-flange', 'delivery-flange'], 'Disconnect the coupling and both flanges.', 'External shaft and pipe connections must be released before shaft removal.'),
      step('Remove the bearing housing', ['bearing-housing'], 'Open and lift off the bearing housing.', 'The housing retains the front and rear shaft bearings.', ['bearing-front', 'bearing-rear']),
      step('Remove both shaft bearings', ['bearing-front', 'bearing-rear'], 'Remove the front and rear bearings from the shaft.', 'The bearings obstruct shaft withdrawal from the casing support.'),
      step('Release the mechanical seal', ['mechanical-seal'], 'Remove the seal from around the shaft.', 'The seal must clear before the protective sleeve can slide off.'),
      step('Remove the shaft sleeve', ['shaft-sleeve'], 'Slide the sleeve off the pump shaft.', 'The sleeve protects the shaft and is free after the seal is removed.'),
      step('Release the casing cover bolts', ['pump-bolt-5', 'pump-bolt-6', 'pump-bolt-7', 'pump-bolt-8'], 'Remove the four bolts around the casing cover.', 'The cover cannot be lifted until its clamp bolts are clear.', ['casing-cover', 'volute-casing']),
      step('Remove the casing cover', ['casing-cover'], 'Lift off the casing cover.', 'The cover must be removed before the impeller can be extracted.'),
      step('Extract the impeller', ['impeller'], 'Pull the impeller clear of the volute.', 'The cover and external shaft connections are now clear.'),
      step('Withdraw the pump shaft', ['pump-shaft'], 'Withdraw the shaft from the casing support.', 'The impeller, seal, sleeve and bearings no longer retain it.'),
      step('Separate the volute casing', ['volute-casing'], 'Lift the volute casing off the stable pump base.', 'The impeller and cover are removed, leaving the base as the reference.')
    ]
  }
};
