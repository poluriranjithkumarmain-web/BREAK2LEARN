const cursorScreenPositions = new WeakMap();

export function isNewerTrackingSequence(sequence,lastAppliedSequence) {
  return Number.isFinite(sequence)&&Number.isFinite(lastAppliedSequence)&&sequence>lastAppliedSequence;
}

export function createOneEuroFilter2D({minCutoff=3.5,beta=.8,derivativeCutoff=1,maxGapMs=450}={}) {
  const minimum=Math.max(.1,Number.isFinite(minCutoff)?minCutoff:3.5);
  const speedGain=Math.max(0,Number.isFinite(beta)?beta:.8);
  const derivativeFrequency=Math.max(.1,Number.isFinite(derivativeCutoff)?derivativeCutoff:1);
  const maximumGap=Math.max(50,Number.isFinite(maxGapMs)?maxGapMs:450);
  let previousInput=null,previousOutput=null,previousVelocity={x:0,y:0},previousTimestamp=null;
  const alpha=(cutoff,dt)=>1/(1+1/(2*Math.PI*cutoff*dt));
  const reset=()=>{previousInput=null;previousOutput=null;previousVelocity={x:0,y:0};previousTimestamp=null;};
  const filter=(point,timestampMs)=>{
    if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||!Number.isFinite(timestampMs))return null;
    const input={x:point.x,y:point.y,z:Number.isFinite(point.z)?point.z:0};
    const elapsed=previousTimestamp===null?Infinity:timestampMs-previousTimestamp;
    if(!previousInput||!previousOutput||!(elapsed>0)||elapsed>maximumGap) {
      previousInput={x:input.x,y:input.y};previousOutput={x:input.x,y:input.y};
      previousVelocity={x:0,y:0};previousTimestamp=timestampMs;
      return input;
    }
    const dt=elapsed/1000,derivativeAlpha=alpha(derivativeFrequency,dt);
    const velocity={
      x:previousVelocity.x+derivativeAlpha*((input.x-previousInput.x)/dt-previousVelocity.x),
      y:previousVelocity.y+derivativeAlpha*((input.y-previousInput.y)/dt-previousVelocity.y)
    };
    const cutoffX=minimum+speedGain*Math.abs(velocity.x),cutoffY=minimum+speedGain*Math.abs(velocity.y);
    const positionAlphaX=alpha(cutoffX,dt),positionAlphaY=alpha(cutoffY,dt);
    const output={
      x:previousOutput.x+positionAlphaX*(input.x-previousOutput.x),
      y:previousOutput.y+positionAlphaY*(input.y-previousOutput.y),
      z:input.z
    };
    previousInput={x:input.x,y:input.y};previousOutput={x:output.x,y:output.y};
    previousVelocity=velocity;previousTimestamp=timestampMs;
    return output;
  };
  return {filter,reset};
}

export function mapHandLandmarkToViewport(point, viewportRect, canvasRect, mirrorX = true, movement = {}) {
  if (!point || !viewportRect || !canvasRect
    || !Number.isFinite(point.x) || !Number.isFinite(point.y)
    || !(viewportRect.width > 0) || !(viewportRect.height > 0)
    || !(canvasRect.width > 0) || !(canvasRect.height > 0)) return null;
  const sourceX=mirrorX?1-point.x:point.x;
  const range=Number.isFinite(movement?.range)?Math.min(1,Math.max(.1,movement.range)):1;
  const sensitivity=Number.isFinite(movement?.sensitivity)?Math.min(3,Math.max(.25,movement.sensitivity)):1;
  const responseExponent=Number.isFinite(movement?.responseExponent)
    ?Math.min(2,Math.max(.7,movement.responseExponent)):1;
  const baseX=Math.min(1,Math.max(0,.5+(sourceX-.5)*sensitivity/range));
  const baseY=Math.min(1,Math.max(0,.5+(point.y-.5)*sensitivity/range));
  // Keep Low's movement gain finite at the live fingertip anchor. A pure
  // power curve above exponent 1 has zero slope at its pivot; below 1 it is
  // unbounded there. Blend Low with linear response and bound High's boost.
  const responseDistance=distance=>{
    const t=Math.min(1,Math.max(0,distance));
    if(responseExponent===1)return t;
    if(responseExponent>1) {
      const blend=Math.min(.6,(responseExponent-1)*1.0);
      return (1-blend)*t+blend*Math.pow(t,responseExponent);
    }
    const boost=Math.min(.45,(1-responseExponent)*1.4);
    return t+boost*t*(1-t);
  };
  const applyResponse=(value,inputPivot,outputPivot)=>{
    if(Number.isFinite(inputPivot)&&Number.isFinite(outputPivot)
      &&inputPivot>1e-6&&inputPivot<1-1e-6&&outputPivot>1e-6&&outputPivot<1-1e-6) {
      return value<=inputPivot
        ?outputPivot*(1-responseDistance((inputPivot-value)/inputPivot))
        :outputPivot+(1-outputPivot)*responseDistance((value-inputPivot)/(1-inputPivot));
    }
    if(responseExponent===1)return value;
    const centered=(value-.5)*2;
    return .5+Math.sign(centered)*.5*responseDistance(Math.abs(centered));
  };
  const normalizedX=Math.min(1,Math.max(0,applyResponse(baseX,movement?.pivot?.input?.x,movement?.pivot?.output?.x)));
  const normalizedY=Math.min(1,Math.max(0,applyResponse(baseY,movement?.pivot?.input?.y,movement?.pivot?.output?.y)));
  const clientX=canvasRect.left+normalizedX*canvasRect.width;
  const clientY=canvasRect.top+normalizedY*canvasRect.height;
  const x=clientX-viewportRect.left;
  const y=clientY-viewportRect.top;
  return {
    x,y,clientX,clientY,
    ndcX:((clientX-canvasRect.left)/canvasRect.width)*2-1,
    ndcY:1-((clientY-canvasRect.top)/canvasRect.height)*2,
    normalizedX,normalizedY,movementInputX:baseX,movementInputY:baseY,
    sourceNormalizedX:sourceX,sourceNormalizedY:point.y,
    movementRange:range,movementSensitivity:sensitivity,responseExponent,
    canvasWidth:canvasRect.width,canvasHeight:canvasRect.height
  };
}

// Convert a projected mechanical route into a unit-length, screen-space path.
// `directions` are the 2D NDC deltas of each corresponding 3D path segment.
export function normalizeViewportPath(directions) {
  if (!Array.isArray(directions) || !directions.length) return null;
  const valid = directions.map((direction, index) => ({
    index,
    x: Number(direction?.x),
    y: Number(direction?.y)
  })).filter(direction => Number.isFinite(direction.x) && Number.isFinite(direction.y));
  const total = valid.reduce((sum, direction) => sum + Math.hypot(direction.x, direction.y), 0);
  if (!(total > 1e-8)) return null;
  let cursor = {x: 0, y: 0};
  const segments = valid.map(direction => {
    const from = cursor;
    const length = Math.hypot(direction.x, direction.y);
    cursor = {x: from.x + direction.x / total, y: from.y + direction.y / total};
    return {index: direction.index, from, to: cursor, length: length / total};
  });
  return {segments, totalLength: 1};
}

export function viewportPathAvailableScale(origin, path) {
  if (!origin || !path?.segments?.length) return Infinity;
  let available = Infinity;
  for (const segment of path.segments) for (const point of [segment.from, segment.to]) {
    if (point.x > 1e-8) available = Math.min(available, (1 - origin.x) / point.x);
    if (point.x < -1e-8) available = Math.min(available, (-1 - origin.x) / point.x);
    if (point.y > 1e-8) available = Math.min(available, (1 - origin.y) / point.y);
    if (point.y < -1e-8) available = Math.min(available, (-1 - origin.y) / point.y);
  }
  return available;
}

export function setCursorScreenPosition(element, x, y) {
  if (!element || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const previous=cursorScreenPositions.get(element);
  if(previous?.x===x&&previous.y===y)return true;
  if (element.dataset.cursorPositioning !== 'transform') {
    element.style.left = '0px';
    element.style.top = '0px';
    element.dataset.cursorPositioning = 'transform';
  }
  element.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
  cursorScreenPositions.set(element,{x,y});
  return true;
}

export function orientViewportPathForOrigin(path, origin, reverseBelow = 0.08) {
  if (!path?.segments?.length || !origin || viewportPathAvailableScale(origin, path) >= reverseBelow) return path;
  const reversed = {segments: path.segments.map(segment => ({
    ...segment,
    from: {x: -segment.from.x, y: -segment.from.y},
    to: {x: -segment.to.x, y: -segment.to.y}
  })), totalLength: path.totalLength};
  return viewportPathAvailableScale(origin, reversed) > viewportPathAvailableScale(origin, path) ? reversed : path;
}

// Project a fingertip displacement (in NDC) onto the normalized screen route.
// `travelSpan` controls how much viewport travel maps to the complete 3D path.
export function projectViewportDeltaToPath(delta, path, travelSpan = 0.9) {
  if (!delta || !path?.segments?.length || !(Number.isFinite(travelSpan) && travelSpan > 0)) return null;
  const point = {x: delta.x / travelSpan, y: delta.y / travelSpan};
  let best = null;
  for (const segment of path.segments) {
    const dx = segment.to.x - segment.from.x, dy = segment.to.y - segment.from.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((point.x - segment.from.x) * dx + (point.y - segment.from.y) * dy) / lengthSquared));
    const x = segment.from.x + dx * t, y = segment.from.y + dy * t;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (!best || distance < best.distance) best = {segmentIndex: segment.index, t, distance};
  }
  return best;
}
