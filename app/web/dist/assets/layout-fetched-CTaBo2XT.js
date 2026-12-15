import { i as isObject, t as time, f as frameData, c as clamp, a as frameSteps, b as bindToScope, d as frame, e as addToScope, g as cancelFrame, m as mixNumber, p as percent, h as px, j as progress, k as circOut, n as noop, l as getSpringOptions, s as secondsToMilliseconds, o as addUniqueItem, r as removeItem, q as analyseComplexValue, u as buildTransformer, v as scaleCorrectors, S as SubscriptionManager, w as getValueTransition, x as microtask, y as createBox, z as createDelta, A as motionValue, B as spring, C as calcGeneratorDuration, D as startValueAnimation, E as notifyLayoutAnimationStart, F as resolveMotionValue, G as compositorLayers, H as getOptimisedAppearId, I as transformGroups, J as transformProps, K as isRepainting, L as addDomEvent, M as rootProjectionNode, N as reactExports } from "./index-BSTg1Vzc.js";
import { a as angleTransforms, s as scalePoint, c as calcLength, h as hasTransform, r as roundBox, t as translateAxis, b as transformBox, d as hasScale, e as calcRelativeBox, f as applyBoxDelta, g as has2DTranslate, i as calcRelativePosition, j as applyTreeDeltas, k as calcBoxDelta, l as hasDistortingTransform, m as isNear, n as eachAxis, o as measureDocumentScroll } from "./measure-BIGibqyK.js";
function isSVGElement(element) {
  return isObject(element) && "ownerSVGElement" in element;
}
function flushFrame() {
  const now = time.now();
  frameData.delta = clamp(0, 1e3 / 60, now - frameData.timestamp);
  frameData.timestamp = now;
  frameData.isProcessing = true;
  frameSteps.update.process(frameData);
  frameSteps.preRender.process(frameData);
  frameSteps.render.process(frameData);
  frameData.isProcessing = false;
}
function delay(callback, timeout) {
  const start = time.now();
  callback = bindToScope(callback);
  const checkElapsed = ({ timestamp }) => {
    const elapsed = timestamp - start;
    if (elapsed >= timeout) {
      cancelFrame(checkElapsed);
      callback(elapsed - timeout);
    }
  };
  frame.setup(checkElapsed, true);
  return addToScope(() => cancelFrame(checkElapsed));
}
function isRefObject(ref) {
  return ref && typeof ref === "object" && Object.prototype.hasOwnProperty.call(ref, "current");
}
function isSVGSVGElement(element) {
  return isSVGElement(element) && element.tagName === "svg";
}
const cornerRadiusProps = [
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomRightRadius",
  "borderBottomLeftRadius"
];
const asNumber = (v) => typeof v === "number" ? v : parseFloat(v);
const isPx = (value) => typeof value === "number" || px.test(value);
function mixValues(target, follow, lead, progress2, shouldCrossfadeOpacity, isOnlyMember) {
  if (shouldCrossfadeOpacity) {
    target.opacity = mixNumber(0, lead.opacity ?? 1, easeCrossfadeIn(progress2));
    target.opacityExit = mixNumber(follow.opacity ?? 1, 0, easeCrossfadeOut(progress2));
  } else if (isOnlyMember) {
    target.opacity = mixNumber(follow.opacity ?? 1, lead.opacity ?? 1, progress2);
  }
  for (let i = 0; i < cornerRadiusProps.length; i++) {
    const borderLabel = cornerRadiusProps[i];
    let followRadius = getRadius(follow, borderLabel);
    let leadRadius = getRadius(lead, borderLabel);
    if (followRadius === void 0 && leadRadius === void 0)
      continue;
    followRadius || (followRadius = 0);
    leadRadius || (leadRadius = 0);
    const canMix = followRadius === 0 || leadRadius === 0 || isPx(followRadius) === isPx(leadRadius);
    if (canMix) {
      target[borderLabel] = Math.max(mixNumber(asNumber(followRadius), asNumber(leadRadius), progress2), 0);
      if (percent.test(leadRadius) || percent.test(followRadius)) {
        target[borderLabel] += "%";
      }
    } else {
      target[borderLabel] = leadRadius;
    }
  }
  for (let i = 0; i < angleTransforms.length; i++) {
    const key = angleTransforms[i];
    if (follow[key] || lead[key]) {
      target[key] = mixNumber(follow[key] || 0, lead[key] || 0, progress2);
    }
  }
}
function getRadius(values, radiusName) {
  return values[radiusName] !== void 0 ? values[radiusName] : values.borderRadius;
}
const easeCrossfadeIn = /* @__PURE__ */ compress(0, 0.5, circOut);
const easeCrossfadeOut = /* @__PURE__ */ compress(0.5, 0.95, noop);
function compress(min, max, easing) {
  return (p) => {
    if (p < min)
      return 0;
    if (p > max)
      return 1;
    return easing(progress(min, max, p));
  };
}
const pointToProgressVelocity = (tx, ty, { x, y }) => {
  const lengthSquared = tx * tx + ty * ty;
  return lengthSquared < 1 ? 0 : -1e3 * (x * tx + y * ty) / lengthSquared;
};
const resolveAutoMass = (t, size = 300) => {
  const mass = clamp(0.25, 2, size / 300);
  const { stiffness, damping } = getSpringOptions({
    ...t,
    duration: t.duration && secondsToMilliseconds(t.duration)
  });
  return { ...t, stiffness, damping: damping * Math.sqrt(mass), mass };
};
function copyAxisInto(axis, originAxis) {
  axis.min = originAxis.min;
  axis.max = originAxis.max;
}
function copyBoxInto(box, originBox) {
  copyAxisInto(box.x, originBox.x);
  copyAxisInto(box.y, originBox.y);
}
function copyAxisDeltaInto(delta, originDelta) {
  delta.translate = originDelta.translate;
  delta.scale = originDelta.scale;
  delta.originPoint = originDelta.originPoint;
  delta.origin = originDelta.origin;
}
function removePointDelta(point, translate, scale, originPoint, boxScale) {
  point -= translate;
  point = scalePoint(point, 1 / scale, originPoint);
  if (boxScale !== void 0) {
    point = scalePoint(point, 1 / boxScale, originPoint);
  }
  return point;
}
function removeAxisDelta(axis, translate = 0, scale = 1, origin = 0.5, boxScale, originAxis = axis, sourceAxis = axis) {
  if (percent.test(translate)) {
    translate = parseFloat(translate);
    const relativeProgress = mixNumber(sourceAxis.min, sourceAxis.max, translate / 100);
    translate = relativeProgress - sourceAxis.min;
  }
  if (typeof translate !== "number")
    return;
  let originPoint = mixNumber(originAxis.min, originAxis.max, origin);
  if (axis === originAxis)
    originPoint -= translate;
  axis.min = removePointDelta(axis.min, translate, scale, originPoint, boxScale);
  axis.max = removePointDelta(axis.max, translate, scale, originPoint, boxScale);
}
function removeAxisTransforms(axis, transforms, [key, scaleKey, originKey], origin, sourceAxis) {
  removeAxisDelta(axis, transforms[key], transforms[scaleKey], transforms[originKey], transforms.scale, origin, sourceAxis);
}
const xKeys = ["x", "scaleX", "originX"];
const yKeys = ["y", "scaleY", "originY"];
function removeBoxTransforms(box, transforms, originBox, sourceBox) {
  removeAxisTransforms(box.x, transforms, xKeys, originBox == null ? void 0 : originBox.x, sourceBox == null ? void 0 : sourceBox.x);
  removeAxisTransforms(box.y, transforms, yKeys, originBox == null ? void 0 : originBox.y, sourceBox == null ? void 0 : sourceBox.y);
}
function isAxisDeltaZero(delta) {
  return delta.translate === 0 && delta.scale === 1;
}
function isDeltaZero(delta) {
  return isAxisDeltaZero(delta.x) && isAxisDeltaZero(delta.y);
}
function axisEquals(a, b) {
  return a.min === b.min && a.max === b.max;
}
function boxEquals(a, b) {
  return axisEquals(a.x, b.x) && axisEquals(a.y, b.y);
}
function axisEqualsRounded(a, b) {
  return Math.round(a.min) === Math.round(b.min) && Math.round(a.max) === Math.round(b.max);
}
function boxEqualsRounded(a, b) {
  return axisEqualsRounded(a.x, b.x) && axisEqualsRounded(a.y, b.y);
}
function aspectRatio(box) {
  return calcLength(box.x) / calcLength(box.y);
}
function axisDeltaEquals(a, b) {
  return a.translate === b.translate && a.scale === b.scale && a.originPoint === b.originPoint;
}
class NodeStack {
  constructor() {
    this.members = [];
  }
  add(node) {
    addUniqueItem(this.members, node);
    for (let i = this.members.length - 1; i >= 0; i--) {
      const member = this.members[i];
      if (member === node || member === this.lead || member === this.prevLead)
        continue;
      const inst = member.instance;
      if ((!inst || inst.isConnected === false) && !member.snapshot) {
        removeItem(this.members, member);
        member.unmount();
      }
    }
    node.scheduleRender();
  }
  remove(node) {
    removeItem(this.members, node);
    if (node === this.prevLead)
      this.prevLead = void 0;
    if (node === this.lead) {
      const prevLead = this.members[this.members.length - 1];
      if (prevLead)
        this.promote(prevLead);
    }
  }
  relegate(node) {
    var _a;
    for (let i = this.members.indexOf(node) - 1; i >= 0; i--) {
      const member = this.members[i];
      if (member.isPresent !== false && ((_a = member.instance) == null ? void 0 : _a.isConnected) !== false) {
        this.promote(member);
        return true;
      }
    }
    return false;
  }
  promote(node, preserveFollowOpacity) {
    var _a;
    const prevLead = this.lead;
    if (node === prevLead)
      return;
    this.prevLead = prevLead;
    this.lead = node;
    node.show();
    if (prevLead) {
      prevLead.updateSnapshot();
      node.scheduleRender();
      const { layoutDependency: prevDep } = prevLead.options;
      const { layoutDependency: nextDep } = node.options;
      if (prevDep === void 0 || prevDep !== nextDep) {
        node.resumeFrom = prevLead;
        if (preserveFollowOpacity)
          prevLead.preserveOpacity = true;
        if (prevLead.snapshot) {
          node.snapshot = prevLead.snapshot;
          node.snapshot.latestValues = prevLead.animationValues || prevLead.latestValues;
        }
        if ((_a = node.root) == null ? void 0 : _a.isUpdating)
          node.isLayoutDirty = true;
      }
      if (node.options.crossfade === false)
        prevLead.hide();
    }
  }
  exitAnimationComplete() {
    this.members.forEach((member) => {
      var _a, _b, _c, _d, _e;
      (_b = (_a = member.options).onExitComplete) == null ? void 0 : _b.call(_a);
      (_e = (_c = member.resumingFrom) == null ? void 0 : (_d = _c.options).onExitComplete) == null ? void 0 : _e.call(_d);
    });
  }
  scheduleRender() {
    this.members.forEach((member) => member.instance && member.scheduleRender(false));
  }
  removeLeadSnapshot() {
    var _a;
    if ((_a = this.lead) == null ? void 0 : _a.snapshot)
      this.lead.snapshot = void 0;
  }
}
function pixelsToPercent(pixels, axis) {
  if (axis.max === axis.min)
    return 0;
  return pixels / (axis.max - axis.min) * 100;
}
const correctBorderRadius = {
  correct: (latest, node) => {
    if (!node.target)
      return latest;
    if (typeof latest === "string") {
      if (px.test(latest)) {
        latest = parseFloat(latest);
      } else {
        return latest;
      }
    }
    const x = pixelsToPercent(latest, node.target.x);
    const y = pixelsToPercent(latest, node.target.y);
    return `${x}% ${y}%`;
  }
};
let lastShadow;
let lastValues;
let lastTemplate;
const correctBoxShadow = {
  correct: (latest, { treeScale, projectionDelta }) => {
    if (latest !== lastShadow) {
      const info = analyseComplexValue(latest);
      lastShadow = latest;
      lastValues = info.values;
      lastTemplate = buildTransformer(info);
    }
    if (lastValues.length > 5)
      return latest;
    const shadow = lastValues.slice();
    const template = lastTemplate;
    const offset = typeof shadow[0] !== "number" ? 1 : 0;
    const xScale = projectionDelta.x.scale * treeScale.x;
    const yScale = projectionDelta.y.scale * treeScale.y;
    shadow[0 + offset] /= xScale;
    shadow[1 + offset] /= yScale;
    const averageScale = mixNumber(xScale, yScale, 0.5);
    if (typeof shadow[2 + offset] === "number")
      shadow[2 + offset] /= averageScale;
    if (typeof shadow[3 + offset] === "number")
      shadow[3 + offset] /= averageScale;
    return template(shadow);
  }
};
const defaultScaleCorrectors = {
  borderRadius: /* @__PURE__ */ Object.assign({}, correctBorderRadius, {
    applyTo: /* @__PURE__ */ cornerRadiusProps.slice()
  }),
  borderTopLeftRadius: correctBorderRadius,
  borderTopRightRadius: correctBorderRadius,
  borderBottomLeftRadius: correctBorderRadius,
  borderBottomRightRadius: correctBorderRadius,
  boxShadow: correctBoxShadow
};
function buildProjectionTransform(delta, treeScale, latestTransform) {
  let transform = "";
  const xTranslate = delta.x.translate / treeScale.x;
  const yTranslate = delta.y.translate / treeScale.y;
  const zTranslate = (latestTransform == null ? void 0 : latestTransform.z) || 0;
  if (zTranslate) {
    transform = `translate3d(${xTranslate}px, ${yTranslate}px, ${zTranslate}px) `;
  } else if (xTranslate || yTranslate) {
    transform = `translate(${xTranslate}px, ${yTranslate}px) `;
  }
  let angles = "";
  if (latestTransform) {
    const { transformPerspective } = latestTransform;
    if (transformPerspective)
      transform = `perspective(${transformPerspective}px) ${transform}`;
    for (let i = 0; i < angleTransforms.length; i++) {
      const key = angleTransforms[i];
      const value = latestTransform[key];
      if (value)
        angles += `${key}(${value}deg) `;
      if (!i && latestTransform.pathRotation)
        angles += `rotate(${latestTransform.pathRotation}deg) `;
    }
  }
  if (angles) {
    if (treeScale.x !== 1 || treeScale.y !== 1) {
      transform += `scale(${1 / treeScale.x}, ${1 / treeScale.y}) `;
    }
    transform += angles;
    const elementScaleX = delta.x.scale * treeScale.x;
    const elementScaleY = delta.y.scale * treeScale.y;
    if (elementScaleX !== 1 || elementScaleY !== 1) {
      transform += `scale(${elementScaleX}, ${elementScaleY})`;
    }
  } else if (delta.x.scale !== 1 || delta.y.scale !== 1) {
    transform += `scale(${delta.x.scale}, ${delta.y.scale})`;
  } else if (!transform && (treeScale.x !== 1 || treeScale.y !== 1)) {
    transform = "scale(1, 1)";
  }
  return transform || "none";
}
const compareByDepth = (a, b) => a.depth - b.depth;
class FlatTree {
  constructor() {
    this.children = /* @__PURE__ */ new Set();
  }
  add(child) {
    this.children.add(child);
    this.sorted = void 0;
  }
  remove(child) {
    this.children.delete(child) && (this.sorted = void 0);
  }
  forEach(callback) {
    const { children } = this;
    const sorted = this.sorted || (this.sorted = [...children].sort(compareByDepth));
    for (let i = 0; i < sorted.length; i++) {
      const child = sorted[i];
      (sorted === this.sorted || children.has(child)) && callback(child);
    }
  }
}
const globalProjectionState = {
  /**
   * Global flag as to whether the tree has animated since the last time
   * we resized the window
   */
  hasAnimatedSinceResize: true,
  /**
   * We set this to true once, on the first update. Any nodes added to the tree beyond that
   * update will be given a `data-projection-id` attribute.
   */
  hasEverUpdated: false
};
const animationTarget = 1e3;
const layerBudget = () => {
  var _a;
  return ((_a = window.matchMedia) == null ? void 0 : _a.call(window, "(pointer: coarse)").matches) ? 100 : 300;
};
let layers = 0;
const starting = [];
const isCorrecting = (node) => {
  const { projectionDelta, treeScale } = node;
  if (projectionDelta.x.scale * treeScale.x !== 1 || projectionDelta.y.scale * treeScale.y !== 1) {
    const values = node.animationValues || node.latestValues;
    for (const key in scaleCorrectors) {
      if (values[key] !== void 0)
        return true;
    }
  }
};
const repaints = (node) => isCorrecting(node) || isRepainting(node.instance);
const countLayer = (node) => {
  const { projectionDelta, treeScale } = node;
  if (!((node.relativeTarget || node.targetDelta) && node.layout && projectionDelta)) {
    node.hasLayer = void 0;
  } else if (node.hasLayer) {
    repaints(node) ? node.hasLayer = false : layers++;
  } else if (node.hasLayer === void 0 && (!isDeltaZero(projectionDelta) || treeScale.x !== 1 || treeScale.y !== 1)) {
    repaints(node) ? node.hasLayer = false : starting.push(node);
  }
};
const hasOwnSpace = (node) => {
  var _a;
  return !!(((_a = node.scroll) == null ? void 0 : _a.wasRoot) || node.options.layoutScroll || hasTransform(node.latestValues));
};
const isAxisInView = (from, to, scroll, size) => Math.max(from.max, to.max) > scroll - size && Math.min(from.min, to.min) < scroll + size * 2;
const isInView = (node, x, y, width, height) => !node.target || hasOwnSpace(node) || node.path.some((ancestor, i) => !!i && hasOwnSpace(ancestor)) || isAxisInView(node.target.x, node.layout.layoutBox.x, x, width) && isAxisInView(node.target.y, node.layout.layoutBox.y, y, height);
let id = 0;
const demoteTransforms = (node) => {
  var _a;
  return node.instance && ((_a = transformGroups.get(node.instance)) == null ? void 0 : _a.demote()) && node.resetSkewAndRotation();
};
function cancelTreeOptimisedTransformAnimations(projectionNode) {
  projectionNode.hasCheckedOptimisedAppear = true;
  if (projectionNode.root === projectionNode)
    return;
  const { visualElement } = projectionNode.options;
  if (!visualElement)
    return;
  const appearId = getOptimisedAppearId(visualElement);
  if (window.MotionHasOptimisedAnimation(appearId, "transform")) {
    const { layout: layout2, layoutId } = projectionNode.options;
    window.MotionCancelOptimisedAnimation(appearId, "transform", frame, !(layout2 || layoutId));
  }
  const { parent } = projectionNode;
  if (parent && !parent.hasCheckedOptimisedAppear) {
    cancelTreeOptimisedTransformAnimations(parent);
  }
}
function getClosestProjectingNode(visualElement) {
  var _a;
  if (!visualElement)
    return void 0;
  return visualElement.options.allowProjection !== false && !((_a = visualElement.projection) == null ? void 0 : _a.isMeasureOnly) ? visualElement.projection : getClosestProjectingNode(visualElement.parent);
}
function createProjectionNode({ attachResizeListener, defaultParent, measureScroll, checkIsScrollRoot, resetTransform }) {
  Object.assign(scaleCorrectors, {
    ...defaultScaleCorrectors,
    ...scaleCorrectors
  });
  return class ProjectionNode {
    /**
     * Create the projection node of a `motion` component's VisualElement,
     * from its props. This runs while the component renders, before its
     * children. It's here rather than in the component so React
     * bundles only include it with the features that supply a
     * ProjectionNode. Vanilla bundles that use the projection node
     * (drag(), animateLayout()) include it too, as a class static
     * can't be tree-shaken.
     */
    static create(visualElement, props, initialPromotionConfig) {
      var _a, _b;
      const prevProjection = visualElement.projection;
      if (prevProjection && !prevProjection.isMeasureOnly)
        return;
      const { layoutId, layout: layout2, drag, dragConstraints, layoutScroll, layoutRoot, layoutAnchor, layoutCrossfade } = props;
      const projection = visualElement.projection = new this(visualElement.latestValues, props["data-framer-portal-id"] ? void 0 : getClosestProjectingNode(visualElement.parent));
      projection.setOptions({
        layoutId,
        layout: layout2,
        alwaysMeasureLayout: !!drag || dragConstraints && isRefObject(dragConstraints),
        visualElement,
        /**
         * TODO: Update options in an effect. This could be tricky as it'll be too late
         * to update by the time layout animations run.
         * We also need to fix this safeToRemove by linking it up to the one returned by usePresence,
         * ensuring it gets called if there's no potential layout animations.
         *
         */
        animationType: typeof layout2 === "string" ? layout2 : "both",
        initialPromotionConfig,
        crossfade: layoutCrossfade,
        layoutScroll,
        layoutRoot,
        layoutAnchor
      });
      if (prevProjection == null ? void 0 : prevProjection.isMeasureOnly) {
        (_a = prevProjection.upgrade) == null ? void 0 : _a.call(prevProjection, [projection]);
      }
      if (visualElement.current && !projection.instance) {
        projection.mount(visualElement.current);
      }
      const lead = (_b = projection.getStack()) == null ? void 0 : _b.lead;
      if (lead && !projection.root.isUpdateBlocked()) {
        lead.willUpdate();
        lead.scheduleCheckAfterUnmount();
      }
    }
    constructor(latestValues = {}, parent = defaultParent == null ? void 0 : defaultParent()) {
      this.id = id++;
      this.animationId = 0;
      this.animationCommitId = 0;
      this.children = /* @__PURE__ */ new Set();
      this.options = {};
      this.isTreeAnimating = false;
      this.isAnimationBlocked = false;
      this.isLayoutDirty = false;
      this.isProjectionDirty = false;
      this.isSharedProjectionDirty = false;
      this.isTransformDirty = false;
      this.updateManuallyBlocked = false;
      this.updateBlockedByResize = false;
      this.isUpdating = false;
      this.isSVG = false;
      this.needsReset = false;
      this.shouldResetTransform = false;
      this.hasCheckedOptimisedAppear = false;
      this.treeScale = { x: 1, y: 1 };
      this.eventHandlers = /* @__PURE__ */ new Map();
      this.hasTreeAnimated = false;
      this.updateScheduled = false;
      this.scheduleUpdate = () => this.update();
      this.projectionUpdateScheduled = false;
      this.checkUpdateFailed = () => {
        if (this.isUpdating) {
          this.isUpdating = false;
          this.clearAllSnapshots();
        }
      };
      this.updateProjection = () => {
        var _a;
        this.projectionUpdateScheduled = false;
        this.nodes.forEach(propagateDirtyNodes);
        this.nodes.forEach(resolveTargetDelta);
        this.nodes.forEach(calcProjection);
        this.nodes.forEach(cleanDirtyNodes);
        layers = compositorLayers;
        this.nodes.forEach(countLayer);
        if (starting.length) {
          const { x, y } = ((_a = this.scroll) == null ? void 0 : _a.offset) || { x: 0, y: 0 };
          const { innerWidth, innerHeight } = window;
          const inView = starting.filter((node) => node.hasLayer = isInView(node, x, y, innerWidth, innerHeight));
          layers + inView.length > layerBudget() && inView.forEach((node) => node.hasLayer = false);
          starting.length = 0;
        }
      };
      this.resolvedRelativeTargetAt = 0;
      this.hasProjected = false;
      this.written = {};
      this.isVisible = true;
      this.animationProgress = 0;
      this.sharedNodes = /* @__PURE__ */ new Map();
      this.stacksChanged = 0;
      this.latestValues = latestValues;
      this.root = parent ? parent.root || parent : this;
      this.path = parent ? [...parent.path, parent] : [];
      this.parent = parent;
      this.depth = parent ? parent.depth + 1 : 0;
      for (let i = 0; i < this.path.length; i++) {
        this.path[i].shouldResetTransform = true;
      }
      if (this.root === this)
        this.nodes = new FlatTree();
    }
    addEventListener(name, handler) {
      if (!this.eventHandlers.has(name)) {
        this.eventHandlers.set(name, new SubscriptionManager());
      }
      return this.eventHandlers.get(name).add(handler);
    }
    notifyListeners(name, ...args) {
      var _a;
      (_a = this.eventHandlers.get(name)) == null ? void 0 : _a.notify(...args);
    }
    hasListeners(name) {
      return this.eventHandlers.has(name);
    }
    /**
     * Lifecycles
     */
    mount(instance) {
      var _a;
      if (this.instance)
        return;
      this.isSVG = isSVGElement(instance) && !isSVGSVGElement(instance);
      this.instance = instance;
      this.written = {};
      const { layoutId, layout: layout2, visualElement } = this.options;
      if (visualElement && !visualElement.current) {
        visualElement.mount(instance);
      }
      this.inTree ? this.root.nodes.add(this) : joinTree(this);
      (_a = this.parent) == null ? void 0 : _a.children.add(this);
      if (this.root.hasTreeAnimated && (layout2 || layoutId)) {
        this.isLayoutDirty = true;
      }
      if (attachResizeListener) {
        let cancelDelay;
        let innerWidth = 0;
        const resizeUnblockUpdate = () => this.root.updateBlockedByResize = false;
        frame.read(() => {
          innerWidth = window.innerWidth;
        });
        attachResizeListener(instance, () => {
          const newInnerWidth = window.innerWidth;
          if (newInnerWidth === innerWidth)
            return;
          innerWidth = newInnerWidth;
          this.root.updateBlockedByResize = true;
          cancelDelay == null ? void 0 : cancelDelay();
          cancelDelay = delay(resizeUnblockUpdate, 250);
          if (globalProjectionState.hasAnimatedSinceResize) {
            globalProjectionState.hasAnimatedSinceResize = false;
            this.nodes.forEach(finishAnimation);
          }
        });
      }
      if (layoutId) {
        this.root.registerSharedNode(layoutId, this);
      }
      this.addLayoutListener();
    }
    /**
     * Only register the layout animation handler if this node requires
     * layout animation. This is called on mount, and again whenever options
     * change, as `layout` or `layoutId` may be enabled after mount.
     */
    addLayoutListener() {
      const { layoutId, layout: layout2, visualElement, animate } = this.options;
      if (!this.instance || this.hasLayoutListener || animate === false || !visualElement || !(layoutId || layout2))
        return;
      this.hasLayoutListener = true;
      this.addEventListener("didUpdate", ({ delta, hasLayoutChanged, hasRelativeLayoutChanged, layout: newLayout }) => {
        var _a, _b;
        if (this.isAnimationBlocked) {
          this.target = void 0;
          this.relativeTarget = void 0;
          return;
        }
        const layoutTransition = this.options.transition || visualElement.getDefaultTransition() || defaultLayoutTransition;
        const { onLayoutAnimationStart, onLayoutAnimationComplete } = visualElement.getProps();
        const hasTargetChanged = !this.targetLayout || !boxEqualsRounded(this.targetLayout, newLayout);
        const hasOnlyRelativeTargetChanged = !hasLayoutChanged && hasRelativeLayoutChanged;
        if (this.options.layoutRoot || this.resumeFrom || hasOnlyRelativeTargetChanged || hasLayoutChanged && (hasTargetChanged || !this.currentAnimation)) {
          if (this.resumeFrom) {
            this.resumingFrom = this.resumeFrom;
            this.resumingFrom.resumingFrom = void 0;
          }
          const animationOptions = {
            ...getValueTransition(layoutTransition, "layout"),
            onPlay: onLayoutAnimationStart,
            onComplete: onLayoutAnimationComplete
          };
          if (visualElement.shouldReduceMotion || this.options.layoutRoot) {
            animationOptions.delay = 0;
            animationOptions.type = false;
          }
          this.startAnimation(animationOptions);
          this.setAnimationOrigin(delta, hasOnlyRelativeTargetChanged, animationOptions.path);
        } else {
          if (!hasLayoutChanged) {
            finishAnimation(this);
          }
          this.isLead() && ((_b = (_a = this.options).onExitComplete) == null ? void 0 : _b.call(_a));
        }
        this.targetLayout = newLayout;
      });
    }
    unmount() {
      var _a, _b;
      this.options.layoutId && this.willUpdate(true, true);
      this.root.nodes.remove(this);
      (_a = this.getStack()) == null ? void 0 : _a.remove(this);
      (_b = this.parent) == null ? void 0 : _b.children.delete(this);
      this.instance = void 0;
      this.eventHandlers.clear();
      this.hasLayoutListener = false;
      cancelFrame(this.updateProjection);
    }
    // only on the root
    blockUpdate() {
      this.updateManuallyBlocked = true;
    }
    unblockUpdate() {
      this.updateManuallyBlocked = false;
    }
    isUpdateBlocked() {
      return this.updateManuallyBlocked || this.updateBlockedByResize;
    }
    // Note: currently only running on root node
    startUpdate(isUnmount) {
      var _a, _b;
      if (this.isUpdateBlocked())
        return;
      this.isUpdating = true;
      this.pageBoxes = /* @__PURE__ */ new Map();
      (_a = this.nodes) == null ? void 0 : _a.forEach(resetSkewAndRotation);
      this.animationId++;
      isUnmount || ((_b = this.nodes) == null ? void 0 : _b.forEach(snapshotDragged));
    }
    getTransformTemplate() {
      const { visualElement } = this.options;
      return visualElement == null ? void 0 : visualElement.getProps().transformTemplate;
    }
    willUpdate(shouldNotifyListeners = true, isUnmount) {
      var _a, _b;
      this.root.hasTreeAnimated = true;
      joinTree(this, true);
      if (this.root.isUpdateBlocked()) {
        (_b = (_a = this.options).onExitComplete) == null ? void 0 : _b.call(_a);
        return;
      }
      if (window.MotionCancelOptimisedAnimation && !this.hasCheckedOptimisedAppear) {
        cancelTreeOptimisedTransformAnimations(this);
      }
      !this.root.isUpdating && this.root.startUpdate(isUnmount);
      if (isUnmount)
        this.root.pageBoxes = void 0;
      if (this.isLayoutDirty)
        return;
      demoteTransforms(this);
      this.isLayoutDirty = true;
      for (let i = 0; i < this.path.length; i++) {
        const node = this.path[i];
        prepareAncestor(node);
        if (node.options.layoutRoot) {
          node.willUpdate(false);
        }
        if (node.isAnimationBlocked) {
          node.dragSnapshot || (node.dragSnapshot = node.measure());
          this.dragAncestor = node;
        }
      }
      const { layoutId, layout: layout2 } = this.options;
      if (layoutId === void 0 && !layout2)
        return;
      const transformTemplate = this.getTransformTemplate();
      this.prevTransformTemplateValue = transformTemplate ? transformTemplate(this.latestValues, "") : void 0;
      this.updateSnapshot();
      shouldNotifyListeners && this.notifyListeners("willUpdate");
    }
    update() {
      this.updateScheduled = false;
      this.pageBoxes = void 0;
      const updateWasBlocked = this.isUpdateBlocked();
      if (updateWasBlocked) {
        const wasBlockedByResize = this.updateBlockedByResize;
        this.unblockUpdate();
        this.updateBlockedByResize = false;
        this.clearAllSnapshots();
        if (wasBlockedByResize) {
          this.nodes.forEach(forceLayoutMeasure);
        }
        this.nodes.forEach(clearMeasurements);
        return;
      }
      if (this.animationId <= this.animationCommitId) {
        this.nodes.forEach(clearIsLayoutDirty);
        return;
      }
      this.animationCommitId = this.animationId;
      if (!this.isUpdating) {
        this.nodes.forEach(clearIsLayoutDirty);
      } else {
        this.isUpdating = false;
        this.nodes.forEach(ensureDraggedNodesSnapshotted);
        this.nodes.forEach(syncRelativeLayout);
        this.nodes.forEach(resetTransformStyle);
        this.pageBoxes = /* @__PURE__ */ new Map();
        this.nodes.forEach(updateLayout);
        this.pageBoxes = void 0;
        this.nodes.forEach(notifyLayoutUpdate);
      }
      this.clearAllSnapshots();
      flushFrame();
    }
    didUpdate() {
      if (!this.updateScheduled) {
        this.updateScheduled = true;
        microtask.read(this.scheduleUpdate);
      }
    }
    clearAllSnapshots() {
      this.pageBoxes = void 0;
      this.nodes.forEach(clearSnapshot);
      this.sharedNodes.forEach((stack, layoutId) => stack.members.length ? stack.removeLeadSnapshot() : this.sharedNodes.delete(layoutId) && this.stacksChanged++);
    }
    scheduleUpdateProjection() {
      if (!this.projectionUpdateScheduled) {
        this.projectionUpdateScheduled = true;
        frame.preRender(this.updateProjection, false, true);
      }
    }
    scheduleCheckAfterUnmount() {
      frame.postRender(() => {
        if (this.isLayoutDirty) {
          this.root.didUpdate();
        } else {
          this.root.checkUpdateFailed();
        }
      });
    }
    /**
     * Update measurements
     */
    updateSnapshot() {
      var _a, _b;
      if (this.snapshot || !this.instance)
        return;
      const snapshot = this.measure();
      const { x, y } = snapshot.measuredBox;
      this.snapshot = calcLength(x) || calcLength(y) ? snapshot : void 0;
      if (this.snapshot) {
        const { visualElement } = this.options;
        const isRunning = ((_a = this.currentAnimation) == null ? void 0 : _a.state) === "running";
        const edges = isRunning && this.animationEdges;
        if (isRunning && this.relativeTarget) {
          this.snapshot.relativeVelocity = ((_b = this.relativeVelocity) == null ? void 0 : _b.slice()) || [];
        }
        const value = this.motionValue;
        const progress2 = edges && (value.current - value.prevFrameValue) / (value.updatedAt - value.prevUpdatedAt) || 0;
        const velocity = [0, 1, 2, 3, 4, 5].map((i) => {
          var _a2;
          return (i < 4 ? edges && (this.edgeValues ? this.edgeVelocity(i) : -edges[i] * progress2) : (_a2 = visualElement == null ? void 0 : visualElement.getValue(i < 5 ? "x" : "y")) == null ? void 0 : _a2.getVelocity()) || 0;
        });
        if (velocity.some(Boolean))
          this.snapshot.velocity = velocity;
      }
    }
    updateLayout() {
      if (!this.instance)
        return;
      this.updateScroll();
      if (!(this.options.alwaysMeasureLayout && this.isLead()) && !this.isLayoutDirty) {
        return;
      }
      if (this.resumeFrom && !this.resumeFrom.instance) {
        for (let i = 0; i < this.path.length; i++) {
          const node = this.path[i];
          node.updateScroll();
        }
      }
      const prevLayout = this.layout;
      this.layout = this.measure(false);
      if (!this.layoutCorrected)
        this.layoutCorrected = createBox();
      this.isLayoutDirty = false;
      this.projectionDelta = void 0;
      this.notifyListeners("measure", this.layout.layoutBox);
      const { visualElement } = this.options;
      visualElement == null ? void 0 : visualElement.notify("LayoutMeasure", this.layout.layoutBox, prevLayout == null ? void 0 : prevLayout.layoutBox);
    }
    updateScroll(phase = "measure") {
      const { scroll, instance } = this;
      const { animationId } = this.root;
      if (this.options.layoutScroll && instance && !(scroll && scroll.animationId === animationId && scroll.phase === phase)) {
        const isRoot = checkIsScrollRoot(instance);
        this.scroll = {
          animationId,
          phase,
          isRoot,
          offset: measureScroll(instance),
          wasRoot: scroll ? scroll.isRoot : isRoot
        };
      }
    }
    resetTransform() {
      if (!resetTransform)
        return;
      const isResetRequested = this.isLayoutDirty || this.shouldResetTransform || this.options.alwaysMeasureLayout;
      isResetRequested && demoteTransforms(this);
      const hasProjection = this.projectionDelta && !isDeltaZero(this.projectionDelta);
      const transformTemplate = this.getTransformTemplate();
      const transformTemplateValue = transformTemplate ? transformTemplate(this.latestValues, "") : void 0;
      const transformTemplateHasChanged = transformTemplateValue !== this.prevTransformTemplateValue;
      if (isResetRequested && this.instance && (hasProjection || hasTransform(this.latestValues) || transformTemplateHasChanged)) {
        resetTransform(this.instance, transformTemplateValue);
        this.shouldResetTransform = false;
        this.scheduleRender();
      }
    }
    measure(removeTransform = true) {
      const pageBox = this.measurePageBox();
      let layoutBox = this.removeElementScroll(pageBox);
      if (removeTransform) {
        layoutBox = this.removeTransform(layoutBox);
      }
      roundBox(layoutBox);
      return {
        animationId: this.root.animationId,
        measuredBox: pageBox,
        layoutBox,
        latestValues: {},
        source: this.id
      };
    }
    measurePageBox() {
      var _a;
      const { visualElement } = this.options;
      if (!visualElement)
        return createBox();
      const box = visualElement.measureViewportBox();
      const wasInScrollRoot = ((_a = this.scroll) == null ? void 0 : _a.wasRoot) || this.path.some(checkNodeWasScrollRoot);
      if (!wasInScrollRoot) {
        const { scroll } = this.root;
        if (scroll) {
          translateAxis(box.x, scroll.offset.x);
          translateAxis(box.y, scroll.offset.y);
        }
      }
      return box;
    }
    removeElementScroll(box) {
      var _a;
      const boxWithoutScroll = createBox();
      copyBoxInto(boxWithoutScroll, box);
      if ((_a = this.scroll) == null ? void 0 : _a.wasRoot) {
        return boxWithoutScroll;
      }
      for (let i = 0; i < this.path.length; i++) {
        const node = this.path[i];
        const { scroll, options } = node;
        if (node !== this.root && scroll && options.layoutScroll) {
          if (scroll.wasRoot) {
            copyBoxInto(boxWithoutScroll, box);
          }
          translateAxis(boxWithoutScroll.x, scroll.offset.x);
          translateAxis(boxWithoutScroll.y, scroll.offset.y);
        }
      }
      return boxWithoutScroll;
    }
    applyTransform(box, transformOnly = false, output, skipOwnTransform, start = 0) {
      var _a, _b;
      const withTransforms = output || createBox();
      copyBoxInto(withTransforms, box);
      for (let i = start; i < this.path.length; i++) {
        const node = this.path[i];
        if (!transformOnly && node.options.layoutScroll && node.scroll && node !== node.root) {
          translateAxis(withTransforms.x, -node.scroll.offset.x);
          translateAxis(withTransforms.y, -node.scroll.offset.y);
        }
        if (!hasTransform(node.latestValues))
          continue;
        transformBox(withTransforms, node.latestValues, (_a = node.layout) == null ? void 0 : _a.layoutBox);
      }
      if (!skipOwnTransform && hasTransform(this.latestValues)) {
        transformBox(withTransforms, this.latestValues, (_b = this.layout) == null ? void 0 : _b.layoutBox);
      }
      return withTransforms;
    }
    removeTransform(box) {
      var _a;
      const boxWithoutTransform = createBox();
      copyBoxInto(boxWithoutTransform, box);
      for (let i = 0; i < this.path.length; i++) {
        const node = this.path[i];
        if (!hasTransform(node.latestValues))
          continue;
        let sourceBox;
        if (node.instance) {
          hasScale(node.latestValues) && node.updateSnapshot();
          const { pageBoxes } = this.root;
          sourceBox = pageBoxes == null ? void 0 : pageBoxes.get(node);
          if (!sourceBox) {
            sourceBox = createBox();
            copyBoxInto(sourceBox, node.measurePageBox());
            pageBoxes == null ? void 0 : pageBoxes.set(node, sourceBox);
          }
        }
        removeBoxTransforms(boxWithoutTransform, node.latestValues, (_a = node.snapshot) == null ? void 0 : _a.layoutBox, sourceBox);
      }
      if (hasTransform(this.latestValues)) {
        removeBoxTransforms(boxWithoutTransform, this.latestValues);
      }
      return boxWithoutTransform;
    }
    setTargetDelta(delta) {
      this.targetDelta = delta;
      this.root.scheduleUpdateProjection();
      this.isProjectionDirty = true;
    }
    setOptions(options) {
      this.options = { ...this.options, ...options };
      this.addLayoutListener();
      joinTree(this);
    }
    clearMeasurements() {
      this.scroll = void 0;
      this.layout = void 0;
      this.snapshot = void 0;
      this.prevTransformTemplateValue = void 0;
      this.targetDelta = void 0;
      this.target = void 0;
      this.isLayoutDirty = false;
    }
    forceRelativeParentToResolveTarget() {
      const { relativeParent } = this;
      relativeParent && relativeParent.resolvedRelativeTargetAt !== frameData.timestamp && relativeParent.resolveTargetDelta(true);
    }
    resolveTargetDelta(forceRecalculation = false) {
      var _a, _b;
      const lead = this.getLead();
      this.isProjectionDirty || (this.isProjectionDirty = lead.isProjectionDirty);
      this.isTransformDirty || (this.isTransformDirty = lead.isTransformDirty);
      this.isSharedProjectionDirty || (this.isSharedProjectionDirty = lead.isSharedProjectionDirty);
      const isShared = !!this.resumingFrom || this !== lead;
      const canSkip = !(forceRecalculation || isShared && this.isSharedProjectionDirty || this.isProjectionDirty || ((_a = this.parent) == null ? void 0 : _a.isProjectionDirty) || this.attemptToResolveRelativeTarget || this.root.updateBlockedByResize);
      if (canSkip)
        return;
      const { layout: layout2, layoutId } = this.options;
      if (!this.layout || !(layout2 || layoutId))
        return;
      this.resolvedRelativeTargetAt = frameData.timestamp;
      const relativeParent = this.getClosestProjectingParent();
      if (!this.targetDelta && !this.relativeTarget) {
        if (this.options.layoutAnchor !== false && (relativeParent == null ? void 0 : relativeParent.layout)) {
          this.createRelativeTarget(relativeParent, this.layout.layoutBox, relativeParent.layout.layoutBox);
        } else {
          this.removeRelativeTarget();
        }
      }
      if (!this.relativeTarget && !this.targetDelta)
        return;
      if (!this.target) {
        this.target = createBox();
        this.targetWithTransforms = createBox();
      }
      if (this.relativeTarget && this.relativeTargetOrigin && ((_b = this.relativeParent) == null ? void 0 : _b.target)) {
        this.forceRelativeParentToResolveTarget();
        calcRelativeBox(this.target, this.relativeTarget, this.relativeParent.target, this.options.layoutAnchor || void 0);
      } else if (this.targetDelta) {
        if (this.resumingFrom) {
          this.applyTransform(this.layout.layoutBox, false, this.target, true);
        } else {
          copyBoxInto(this.target, this.layout.layoutBox);
        }
        applyBoxDelta(this.target, this.targetDelta);
      } else {
        copyBoxInto(this.target, this.layout.layoutBox);
      }
      if (this.attemptToResolveRelativeTarget) {
        this.attemptToResolveRelativeTarget = false;
        if (this.options.layoutAnchor !== false && relativeParent && (!relativeParent.resumingFrom === !this.resumingFrom || /**
         * Shared layout animations within a layoutRoot
         * animate relative to it.
         */
        relativeParent.options.layoutRoot && !relativeParent.resumingFrom) && !relativeParent.options.layoutScroll && relativeParent.target && this.animationProgress !== 1) {
          this.createRelativeTarget(relativeParent, this.target, relativeParent.target);
        } else {
          this.relativeParent = this.relativeTarget = void 0;
        }
      }
    }
    getClosestProjectingParent() {
      if (!this.parent || hasScale(this.parent.latestValues) || has2DTranslate(this.parent.latestValues)) {
        return void 0;
      }
      if (this.parent.isProjecting()) {
        return this.parent;
      } else {
        return this.parent.getClosestProjectingParent();
      }
    }
    isProjecting() {
      return !!((this.relativeTarget || this.targetDelta || this.options.layoutRoot) && this.layout);
    }
    createRelativeTarget(relativeParent, layout2, parentLayout) {
      this.relativeParent = relativeParent;
      this.forceRelativeParentToResolveTarget();
      this.relativeTarget = createBox();
      this.relativeTargetOrigin = createBox();
      calcRelativePosition(this.relativeTargetOrigin, layout2, parentLayout, this.options.layoutAnchor || void 0);
      copyBoxInto(this.relativeTarget, this.relativeTargetOrigin);
    }
    removeRelativeTarget() {
      this.relativeParent = this.relativeTarget = void 0;
    }
    /**
     * Before its element's node flushes: queue the keys the projection
     * can write over, if only the projection asked for the flush. If
     * anything else will be written to the element, forget what was
     * last written, so it's all written again.
     */
    prepareFlush(node) {
      if (node.isProjectionPending) {
        node.isProjectionPending = false;
        node.isAllPending || node.queueAll(isProjectionStyle);
      }
      if (node.numPending || node.isAllPending)
        this.written = {};
    }
    calcProjection() {
      var _a, _b;
      const lead = this.getLead();
      const isShared = !!this.resumingFrom || this !== lead;
      if (!(this.isProjectionDirty || ((_a = this.parent) == null ? void 0 : _a.isProjectionDirty) || isShared && (this.isSharedProjectionDirty || this.isTransformDirty) || this.resolvedRelativeTargetAt === frameData.timestamp))
        return;
      const { layout: layout2, layoutId } = this.options;
      this.isTreeAnimating = !!(((_b = this.parent) == null ? void 0 : _b.isTreeAnimating) || this.currentAnimation || this.pendingAnimation);
      if (!this.isTreeAnimating) {
        this.targetDelta = this.relativeTarget = void 0;
      }
      if (!this.layout || !(layout2 || layoutId))
        return;
      copyBoxInto(this.layoutCorrected, this.layout.layoutBox);
      const prevTreeScaleX = this.treeScale.x;
      const prevTreeScaleY = this.treeScale.y;
      applyTreeDeltas(this.layoutCorrected, this.treeScale, this.path, isShared && (lead.relativeTarget && !lead.relativeParent.resumingFrom ? lead.relativeParent : true));
      if (lead.layout && !lead.target && (this.treeScale.x !== 1 || this.treeScale.y !== 1)) {
        lead.target = lead.layout.layoutBox;
        lead.targetWithTransforms = createBox();
      }
      const { target } = lead;
      if (!target) {
        if (this.prevProjectionDelta) {
          this.createProjectionDeltas();
          this.scheduleRender();
        }
        return;
      }
      if (!this.projectionDelta || !this.prevProjectionDelta) {
        this.createProjectionDeltas();
      } else {
        copyAxisDeltaInto(this.prevProjectionDelta.x, this.projectionDelta.x);
        copyAxisDeltaInto(this.prevProjectionDelta.y, this.projectionDelta.y);
      }
      calcBoxDelta(this.projectionDelta, this.layoutCorrected, target, this.latestValues);
      if (this.treeScale.x !== prevTreeScaleX || this.treeScale.y !== prevTreeScaleY || !axisDeltaEquals(this.projectionDelta.x, this.prevProjectionDelta.x) || !axisDeltaEquals(this.projectionDelta.y, this.prevProjectionDelta.y)) {
        this.hasProjected = true;
        this.scheduleRender();
        this.notifyListeners("projectionUpdate", target);
      }
    }
    hide() {
      this.isVisible = false;
    }
    show() {
      this.isVisible = true;
    }
    scheduleRender(notifyAll = true) {
      var _a;
      const ve = this.options.visualElement;
      if (ve == null ? void 0 : ve.current) {
        ve.isProjectionPending = true;
        ve.requestFlush();
      }
      if (notifyAll) {
        (_a = this.getStack()) == null ? void 0 : _a.scheduleRender();
      }
      if (this.resumingFrom && !this.resumingFrom.instance) {
        this.resumingFrom = void 0;
      }
    }
    createProjectionDeltas() {
      this.prevProjectionDelta = createDelta();
      this.projectionDelta = createDelta();
      this.projectionDeltaWithTransform = createDelta();
    }
    setAnimationOrigin(delta, hasOnlyRelativeTargetChanged = false, pathFn) {
      var _a, _b, _c;
      const snapshot = this.snapshot;
      const snapshotLatestValues = snapshot ? snapshot.latestValues : {};
      const mixedValues = { ...this.latestValues };
      const targetDelta = createDelta();
      if (!((_a = this.relativeParent) == null ? void 0 : _a.options.layoutRoot)) {
        this.relativeTarget = this.relativeTargetOrigin = void 0;
      }
      this.attemptToResolveRelativeTarget = !hasOnlyRelativeTargetChanged;
      const relativeLayout = createBox();
      const isSharedLayoutAnimation = (snapshot == null ? void 0 : snapshot.source) !== ((_b = this.layout) == null ? void 0 : _b.source);
      const stack = this.getStack();
      const isOnlyMember = !stack || stack.members.length <= 1;
      const shouldCrossfadeOpacity = isSharedLayoutAnimation && !isOnlyMember && this.options.crossfade !== false && !this.path.some(hasOpacityCrossfade);
      this.animationProgress = 0;
      let prevRelativeTarget;
      const interpolate = pathFn == null ? void 0 : pathFn.interpolateProjection(delta);
      const box = (_c = this.layout) == null ? void 0 : _c.layoutBox;
      let edges = box && [box.x.min, box.x.max, box.y.min, box.y.max].map((edge, i) => {
        const { translate, scale, originPoint } = delta[i < 2 ? "x" : "y"];
        return (edge - originPoint) * (scale - 1) + translate;
      });
      if (!(edges == null ? void 0 : edges.every(isFinite)))
        edges = void 0;
      this.animationEdges = edges;
      this.edgeValues = this.startVelocity = this.impulse = this.relativeVelocity = this.relativeStart = void 0;
      const velocity = snapshot == null ? void 0 : snapshot.velocity;
      const relative = (snapshot == null ? void 0 : snapshot.relativeVelocity) || velocity;
      if ((relative == null ? void 0 : relative.slice(0, 4).some(Boolean)) && this.getClosestProjectingParent()) {
        this.relativeStart = relative;
      }
      if (velocity && edges) {
        const v = velocity.slice(0, 4).map((edge, i) => edge + (isSharedLayoutAnimation ? velocity[4 + (i >> 1)] : 0));
        if (v.some(Boolean)) {
          this.startVelocity = interpolate ? pointToProgressVelocity(delta.x.translate, delta.y.translate, { x: (v[0] + v[1]) / 2, y: (v[2] + v[3]) / 2 }) : v;
        }
      }
      this.mixTargetDelta = (latest) => {
        var _a2;
        const progress2 = latest / 1e3;
        const point = interpolate == null ? void 0 : interpolate(progress2);
        const values = this.edgeValues;
        for (let i = 0; i < 2; i++) {
          const axis = i ? "y" : "x";
          values ? edgesToDelta(targetDelta[axis], delta[axis], this.layout.layoutBox[axis], values[i * 2], values[i * 2 + 1]) : mixAxisDeltaLinear(targetDelta[axis], delta[axis], progress2);
        }
        if (point) {
          targetDelta.x.translate = point.x;
          targetDelta.y.translate = point.y;
        }
        this.setTargetDelta(targetDelta);
        if (this.relativeTarget && this.relativeTargetOrigin && this.layout && ((_a2 = this.relativeParent) == null ? void 0 : _a2.layout)) {
          calcRelativePosition(relativeLayout, this.layout.layoutBox, this.relativeParent.layout.layoutBox, this.options.layoutAnchor || void 0);
          const from = this.relativeTargetOrigin;
          const to = relativeLayout;
          mixBox(this.relativeTarget, from, to, progress2);
          if (this.isSpringLayout) {
            const box2 = this.relativeTarget;
            const impulse = this.impulse || 0;
            const start = this.relativeStart;
            const now = time.now();
            const dt = (now - this.relativeTime) / 1e3;
            this.relativeTime = now;
            const speeds = this.relativeVelocity || (this.relativeVelocity = [0, 0, 0, 0]);
            for (let i = 0; i < 4; i++) {
              const axis = i < 2 ? "x" : "y";
              const edge = i & 1 ? "max" : "min";
              if (start)
                box2[axis][edge] += start[i] * impulse;
              if (prevRelativeTarget && dt > 0) {
                speeds[i] = (box2[axis][edge] - prevRelativeTarget[axis][edge]) / dt;
              }
            }
          }
          if (prevRelativeTarget && boxEquals(this.relativeTarget, prevRelativeTarget)) {
            this.isProjectionDirty = false;
          }
          if (!prevRelativeTarget)
            prevRelativeTarget = createBox();
          copyBoxInto(prevRelativeTarget, this.relativeTarget);
        }
        if (isSharedLayoutAnimation) {
          this.animationValues = mixedValues;
          mixValues(mixedValues, snapshotLatestValues, this.latestValues, progress2, shouldCrossfadeOpacity, isOnlyMember);
        }
        if ((point == null ? void 0 : point.rotate) !== void 0) {
          if (!this.animationValues)
            this.animationValues = mixedValues;
          this.animationValues.pathRotation = point.rotate;
        }
        this.animationValues && this.scheduleRender();
        this.animationProgress = progress2;
      };
      this.mixTargetDelta(this.options.layoutRoot ? 1e3 : 0);
    }
    startAnimation(options) {
      var _a, _b, _c;
      this.notifyListeners("animationStart");
      const isSpring = this.isSpringLayout = options.type === "spring";
      const { transition: clockKey } = this.options;
      (_a = this.currentAnimation) == null ? void 0 : _a.stop();
      (_c = (_b = this.resumingFrom) == null ? void 0 : _b.currentAnimation) == null ? void 0 : _c.stop();
      if (this.resumingFrom)
        this.resumingFrom.edgeValues = void 0;
      this.pendingAnimation && cancelFrame(this.pendingAnimation);
      this.pendingAnimation = frame.update(() => {
        var _a2;
        globalProjectionState.hasAnimatedSinceResize = true;
        this.motionValue || (this.motionValue = motionValue(0));
        this.motionValue.jump(0, false);
        const velocity = this.startVelocity;
        this.startVelocity = void 0;
        let transition = options;
        let mainVelocity = 0;
        if (isSpring) {
          if (options.mass === "auto") {
            const box = (_a2 = this.layout) == null ? void 0 : _a2.layoutBox;
            transition = resolveAutoMass(options, box && Math.sqrt(calcLength(box.x) * calcLength(box.y)));
          }
          const relative = this.relativeStart;
          if ((velocity || relative) && !options.repeat) {
            if (typeof velocity === "number") {
              mainVelocity = velocity;
            } else {
              const edges = velocity && this.animationEdges;
              transition = {
                ...transition,
                type: (o) => {
                  const springs = [
                    o.velocity,
                    ...velocity || []
                  ].map((v, i) => spring({
                    ...o,
                    keyframes: i ? [edges[i - 1], 0] : o.keyframes,
                    velocity: v
                  }));
                  const count = springs.length;
                  relative && springs.push(spring({
                    ...o,
                    keyframes: [0, 0],
                    velocity: 1e3,
                    restDelta: 0.5,
                    restSpeed: 5
                  }));
                  let time2 = 0;
                  const values = [];
                  const generator = {
                    calculatedDuration: null,
                    next: (t) => {
                      time2 = t;
                      const state = springs[0].next(t);
                      let done = state.done;
                      for (let i = 1; i < springs.length; i++) {
                        const { value, done: rest } = springs[i].next(t);
                        if (i < count) {
                          values[i - 1] = value;
                        } else {
                          this.impulse = value / 1e3;
                        }
                        done = done && rest;
                      }
                      if (edges)
                        this.edgeValues = values;
                      state.done = done;
                      return state;
                    }
                  };
                  generator.calculatedDuration = calcGeneratorDuration(generator);
                  generator.next(0);
                  this.edgeVelocity = (i) => springs[i + 1].velocity(time2);
                  return generator;
                }
              };
            }
          }
        }
        this.motionValue.run(startValueAnimation(getLayoutClock(clockKey), "", this.motionValue, [0, 1e3], {
          ...transition,
          velocity: mainVelocity,
          isSync: true,
          onUpdate: (latest) => {
            this.mixTargetDelta(latest);
            options.onUpdate && options.onUpdate(latest);
          },
          onComplete: () => {
            options.onComplete && options.onComplete();
            this.completeAnimation();
          }
        }));
        this.currentAnimation = this.motionValue.animation;
        notifyLayoutAnimationStart(this.currentAnimation, this);
        if (this.resumingFrom) {
          this.resumingFrom.currentAnimation = this.currentAnimation;
        }
        this.pendingAnimation = void 0;
      });
    }
    completeAnimation() {
      var _a;
      if (this.resumingFrom) {
        this.resumingFrom.currentAnimation = void 0;
        this.resumingFrom.preserveOpacity = void 0;
      }
      (_a = this.getStack()) == null ? void 0 : _a.exitAnimationComplete();
      this.resumingFrom = this.currentAnimation = this.animationValues = this.edgeValues = this.edgeVelocity = this.impulse = void 0;
      this.notifyListeners("animationComplete");
    }
    finishAnimation() {
      var _a;
      if (this.currentAnimation) {
        this.edgeValues = this.impulse = void 0;
        (_a = this.mixTargetDelta) == null ? void 0 : _a.call(this, animationTarget);
        this.currentAnimation.stop();
      }
      this.completeAnimation();
    }
    applyTransformsToTarget() {
      const lead = this.getLead();
      const { targetWithTransforms, layout: layout2, latestValues } = lead;
      let { target } = lead;
      if (!targetWithTransforms || !target || !layout2)
        return;
      if (this !== lead && this.layout && shouldAnimatePositionOnly(this.options.animationType, this.layout.layoutBox, layout2.layoutBox)) {
        const { layoutBox } = this.layout;
        const leadTarget = target;
        target = this.target || createBox();
        alignAxis(target.x, leadTarget.x, layoutBox.x);
        alignAxis(target.y, leadTarget.y, layoutBox.y);
      }
      copyBoxInto(targetWithTransforms, target);
      transformBox(targetWithTransforms, latestValues);
      calcBoxDelta(this.projectionDeltaWithTransform, this.layoutCorrected, targetWithTransforms, latestValues);
    }
    registerSharedNode(layoutId, node) {
      if (!this.sharedNodes.has(layoutId)) {
        this.sharedNodes.set(layoutId, new NodeStack());
        this.stacksChanged++;
      }
      const stack = this.sharedNodes.get(layoutId);
      stack.add(node);
      const config = node.options.initialPromotionConfig;
      node.promote({
        transition: config == null ? void 0 : config.transition,
        preserveFollowOpacity: (config == null ? void 0 : config.shouldPreserveFollowOpacity) ? config.shouldPreserveFollowOpacity(node) : void 0
      });
    }
    isLead() {
      const stack = this.getStack();
      return stack ? stack.lead === this : true;
    }
    getLead() {
      var _a;
      return ((_a = this.getStack()) == null ? void 0 : _a.lead) || this;
    }
    getPrevLead() {
      var _a;
      return (_a = this.getStack()) == null ? void 0 : _a.prevLead;
    }
    getStack() {
      const { layoutId } = this.options;
      if (!layoutId)
        return;
      const { root } = this;
      const key = root.stacksChanged + ":" + layoutId;
      if (this.stackFor !== key) {
        this.stack = root.sharedNodes.get(layoutId);
        this.stackFor = key;
      }
      return this.stack;
    }
    promote({ needsReset, transition, preserveFollowOpacity } = {}) {
      var _a;
      (_a = this.getStack()) == null ? void 0 : _a.promote(this, preserveFollowOpacity);
      if (needsReset) {
        this.projectionDelta = void 0;
        this.needsReset = true;
      }
      if (transition)
        this.setOptions({ transition });
    }
    relegate() {
      var _a;
      return ((_a = this.getStack()) == null ? void 0 : _a.relegate(this)) || false;
    }
    resetSkewAndRotation() {
      const { visualElement } = this.options;
      if (!visualElement)
        return;
      const { latestValues } = visualElement;
      if (!hasDistortingTransform(latestValues))
        return;
      const resetValues = {};
      ["z", "skew", "skewZ", ...angleTransforms].forEach((key) => {
        if (latestValues[key]) {
          resetValues[key] = latestValues[key];
          visualElement.setStaticValue(key, 0);
          if (this.animationValues)
            this.animationValues[key] = 0;
        }
      });
      visualElement.render();
      for (const key in resetValues) {
        visualElement.setStaticValue(key, resetValues[key]);
        if (this.animationValues) {
          this.animationValues[key] = resetValues[key];
        }
      }
      visualElement.scheduleRender();
    }
    applyProjectionStyles(targetStyle, styleProp) {
      if (!this.instance || this.isSVG)
        return;
      const { written } = this;
      const write = (key, value) => {
        if (written[key] !== value) {
          targetStyle[key] = written[key] = value;
        }
      };
      const lead = this.getLead();
      const setLayer = (isLayer) => {
        if ((isLayer || this.wroteLayer) && !(styleProp == null ? void 0 : styleProp.willChange) && !this.latestValues.willChange) {
          this.wroteLayer = isLayer;
          write("willChange", isLayer ? "transform" : "");
        }
      };
      if (!this.isVisible && lead !== this) {
        write("visibility", "hidden");
        setLayer();
        return;
      }
      const transformTemplate = this.getTransformTemplate();
      if (this.needsReset) {
        this.needsReset = false;
        write("visibility", "");
        write("opacity", "");
        write("pointerEvents", resolveMotionValue(styleProp == null ? void 0 : styleProp.pointerEvents) || "");
        targetStyle.transform = transformTemplate ? transformTemplate(this.latestValues, "") : "none";
        setLayer();
        return;
      }
      if (!this.projectionDelta || !this.layout || !lead.target) {
        if (this.options.layoutId || this.needsShow) {
          this.needsShow = false;
          write("visibility", "");
          write("opacity", this.latestValues.opacity !== void 0 ? this.latestValues.opacity : 1);
          write("pointerEvents", resolveMotionValue(styleProp == null ? void 0 : styleProp.pointerEvents) || "");
        }
        if (this.hasProjected && !hasTransform(this.latestValues)) {
          targetStyle.transform = transformTemplate ? transformTemplate({}, "") : "none";
          this.hasProjected = false;
        }
        setLayer();
        return;
      }
      write("visibility", "");
      const valuesToRender = lead.animationValues || lead.latestValues;
      const delta = lead !== this || hasScale(this.latestValues) || has2DTranslate(this.latestValues) ? (this.applyTransformsToTarget(), this.projectionDeltaWithTransform) : this.projectionDelta;
      let transform = buildProjectionTransform(delta, this.treeScale, valuesToRender);
      setLayer(transform !== "none" && this.hasLayer);
      if (transformTemplate) {
        transform = transformTemplate(valuesToRender, transform);
      }
      targetStyle.transform = transform;
      const { x, y } = this.projectionDelta;
      write("transformOrigin", `${x.origin * 100}% ${y.origin * 100}% 0`);
      write("opacity", lead.animationValues ? (
        /**
         * If the lead component is animating, assign this either
         * the entering/leaving opacity.
         */
        lead === this ? valuesToRender.opacity ?? this.latestValues.opacity ?? 1 : this.preserveOpacity ? this.latestValues.opacity : valuesToRender.opacityExit
      ) : (
        /**
        * Or we're not animating at all, set the lead component to
        * its layout opacity and other components to hidden.
        */
        lead === this ? valuesToRender.opacity !== void 0 ? valuesToRender.opacity : "" : valuesToRender.opacityExit !== void 0 ? valuesToRender.opacityExit : 0
      ));
      for (const key in scaleCorrectors) {
        if (valuesToRender[key] === void 0)
          continue;
        const { correct, applyTo, isCSSVariable } = scaleCorrectors[key];
        const corrected = transform === "none" ? valuesToRender[key] : correct(valuesToRender[key], lead);
        if (applyTo) {
          const num = applyTo.length;
          for (let i = 0; i < num; i++) {
            targetStyle[applyTo[i]] = corrected;
          }
        } else {
          if (isCSSVariable) {
            targetStyle.setProperty(key, corrected);
          } else {
            targetStyle[key] = corrected;
          }
        }
      }
      if (this.options.layoutId) {
        write("pointerEvents", lead === this ? resolveMotionValue(styleProp == null ? void 0 : styleProp.pointerEvents) || "" : "none");
      }
    }
    clearSnapshot() {
      this.resumeFrom = this.snapshot = this.dragSnapshot = this.dragAncestor = void 0;
    }
    // Only run on root
    resetTree() {
      this.root.nodes.forEach((node) => {
        var _a;
        return (_a = node.currentAnimation) == null ? void 0 : _a.stop();
      });
      this.root.nodes.forEach(clearMeasurements);
      this.root.sharedNodes.clear();
      this.root.stacksChanged++;
    }
  };
}
function joinTree(node, force) {
  var _a;
  const { options } = node;
  if (!node.inTree && (force || options.layout || options.layoutId || options.alwaysMeasureLayout || !node.parent || ((_a = options.visualElement) == null ? void 0 : _a.getProps().onBeforeLayoutMeasure))) {
    node.inTree = true;
    node.parent && joinTree(node.parent, true);
    if (node.instance) {
      node.root.nodes.add(node);
      force && node.root.isUpdating && node.resetSkewAndRotation();
    }
  }
}
function updateLayout(node) {
  node.updateLayout();
  followDraggedAncestor(node);
}
function notifyLayoutUpdate(node) {
  var _a, _b, _c, _d;
  const snapshot = ((_a = node.resumeFrom) == null ? void 0 : _a.snapshot) || node.snapshot;
  if (node.isLead() && node.layout && snapshot && node.hasListeners("didUpdate")) {
    const { layoutBox: layout2, measuredBox: measuredLayout } = node.layout;
    const { animationType } = node.options;
    const isShared = snapshot.source !== node.layout.source;
    const resizeSnapshot = (box, to) => {
      if (animationType === "size") {
        eachAxis((axis) => {
          const length = calcLength(box[axis]);
          box[axis].min = to[axis].min;
          box[axis].max = box[axis].min + length;
        });
      } else if (animationType === "x" || animationType === "y") {
        const snapAxis = animationType === "x" ? "y" : "x";
        copyAxisInto(box[snapAxis], to[snapAxis]);
      } else if (shouldAnimatePositionOnly(animationType, snapshot.layoutBox, layout2)) {
        eachAxis((axis) => {
          const length = calcLength(to[axis]);
          box[axis].max = box[axis].min + length;
          if (node.relativeTarget && !node.currentAnimation) {
            node.isProjectionDirty = true;
            node.relativeTarget[axis].max = node.relativeTarget[axis].min + length;
          }
        });
      }
    };
    const snapshotBox = isShared ? snapshot.measuredBox : snapshot.layoutBox;
    resizeSnapshot(snapshotBox, layout2);
    const layoutDelta = createDelta();
    calcBoxDelta(layoutDelta, layout2, snapshot.layoutBox);
    const visualDelta = createDelta();
    calcBoxDelta(visualDelta, isShared ? node.applyTransform(measuredLayout, true) : layout2, snapshotBox);
    const hasLayoutChanged = !isDeltaZero(layoutDelta);
    let hasRelativeLayoutChanged = false;
    const relativeParent = node.getClosestProjectingParent();
    if (!isShared || (relativeParent == null ? void 0 : relativeParent.options.layoutRoot) && ((_b = node.resumeFrom) == null ? void 0 : _b.path.includes(relativeParent))) {
      if (relativeParent && !relativeParent.resumeFrom) {
        const { snapshot: parentSnapshot, layout: parentLayout } = relativeParent;
        if (parentSnapshot && parentLayout) {
          const anchor = node.options.layoutAnchor || void 0;
          const relativeSnapshot = createBox();
          calcRelativePosition(relativeSnapshot, isShared ? node.resumeFrom.applyTransform(snapshot.layoutBox, true, void 0, true, relativeParent.depth + 1) : snapshot.layoutBox, parentSnapshot.layoutBox, anchor);
          const relativeLayout = createBox();
          calcRelativePosition(relativeLayout, layout2, parentLayout.layoutBox, anchor);
          isShared && resizeSnapshot(relativeSnapshot, relativeLayout);
          if (!boxEqualsRounded(relativeSnapshot, relativeLayout)) {
            hasRelativeLayoutChanged = true;
          }
          if (relativeParent.options.layoutRoot) {
            node.relativeTarget = relativeLayout;
            node.relativeTargetOrigin = relativeSnapshot;
            node.relativeParent = relativeParent;
          }
        }
      }
    }
    node.notifyListeners("didUpdate", {
      layout: layout2,
      snapshot,
      delta: visualDelta,
      layoutDelta,
      hasLayoutChanged,
      hasRelativeLayoutChanged
    });
  } else if (node.isLead()) {
    (_d = (_c = node.options).onExitComplete) == null ? void 0 : _d.call(_c);
  }
  node.options.transition = void 0;
}
function propagateDirtyNodes(node) {
  if (!node.parent)
    return;
  if (!node.isProjecting()) {
    node.isProjectionDirty = node.parent.isProjectionDirty;
  }
  node.isSharedProjectionDirty || (node.isSharedProjectionDirty = !!(node.isProjectionDirty || node.parent.isProjectionDirty || node.parent.isSharedProjectionDirty));
  node.isTransformDirty || (node.isTransformDirty = node.parent.isTransformDirty);
}
function cleanDirtyNodes(node) {
  node.isProjectionDirty = node.isSharedProjectionDirty = node.isTransformDirty = false;
}
function clearSnapshot(node) {
  node.clearSnapshot();
}
function clearMeasurements(node) {
  node.clearMeasurements();
}
function forceLayoutMeasure(node) {
  node.isLayoutDirty = true;
  node.updateLayout();
}
function clearIsLayoutDirty(node) {
  node.isLayoutDirty = false;
}
function followDraggedAncestor(node) {
  const { snapshot, dragAncestor } = node;
  const to = (dragAncestor == null ? void 0 : dragAncestor.isAnimationBlocked) && dragAncestor.layout;
  if (!snapshot || !to || node.resumeFrom || node.isAnimationBlocked)
    return;
  const from = dragAncestor.dragSnapshot;
  eachAxis((axis) => translateAxis(snapshot.layoutBox[axis], to.layoutBox[axis].min - from.layoutBox[axis].min));
}
function prepareAncestor(node) {
  node.shouldResetTransform = true;
  demoteTransforms(node);
  if (typeof node.latestValues.x === "string" || typeof node.latestValues.y === "string") {
    node.isLayoutDirty = true;
  }
  node.updateScroll("snapshot");
}
function snapshotDragged(node) {
  if (node.isAnimationBlocked && node.layout) {
    node.path.forEach(prepareAncestor);
    demoteTransforms(node);
    node.dragSnapshot = node.measure();
  }
}
function ensureDraggedNodesSnapshotted(node) {
  if (node.isAnimationBlocked && node.layout && !node.isLayoutDirty) {
    node.snapshot = node.dragSnapshot || node.layout;
    node.isLayoutDirty = true;
  }
}
function syncRelativeLayout(node) {
  var _a;
  if (node.relativeTarget && ((_a = node.relativeParent) == null ? void 0 : _a.isLayoutDirty)) {
    if (node.currentAnimation) {
      node.isLayoutDirty = true;
    } else {
      node.targetDelta = void 0;
      node.removeRelativeTarget();
    }
  }
}
function resetTransformStyle(node) {
  const { visualElement } = node.options;
  if (visualElement == null ? void 0 : visualElement.getProps().onBeforeLayoutMeasure) {
    visualElement.notify("BeforeLayoutMeasure");
  }
  node.resetTransform();
}
function finishAnimation(node) {
  node.finishAnimation();
  node.targetDelta = node.relativeTarget = node.target = void 0;
  node.isProjectionDirty = true;
}
function resolveTargetDelta(node) {
  node.resolveTargetDelta();
}
function calcProjection(node) {
  node.calcProjection();
}
function resetSkewAndRotation(node) {
  node.resetSkewAndRotation();
}
function edgesToDelta(output, delta, layout2, min, max) {
  const length = layout2.max - layout2.min;
  const scale = length ? Math.max(0, (length + max - min) / length) : 1;
  const origin = output.originPoint = delta.originPoint;
  output.origin = delta.origin;
  output.scale = scale;
  output.translate = layout2.min + min - (origin + (layout2.min - origin) * scale);
}
function mixAxisDeltaLinear(output, delta, p) {
  output.translate = mixNumber(delta.translate, 0, p);
  output.scale = mixNumber(delta.scale, 1, p);
  output.origin = delta.origin;
  output.originPoint = delta.originPoint;
}
function mixAxis(output, from, to, p) {
  output.min = mixNumber(from.min, to.min, p);
  output.max = mixNumber(from.max, to.max, p);
}
function mixBox(output, from, to, p) {
  mixAxis(output.x, from.x, to.x, p);
  mixAxis(output.y, from.y, to.y, p);
}
const isProjectionStyle = (key) => transformProps.has(key) || !!scaleCorrectors[key] || /^(transform|origin|opacity|visibility|pointerEvents)/.test(key);
let clocks;
function getLayoutClock(key) {
  if (!clocks) {
    clocks = /* @__PURE__ */ new Map();
    frame.update(startLayoutClocks, false, true);
  }
  let ref = clocks.get(key);
  ref || clocks.set(key, ref = {});
  return ref;
}
function startLayoutClocks() {
  const started = clocks;
  clocks = void 0;
  started.forEach((ref) => {
    var _a;
    return (_a = ref.animation) == null ? void 0 : _a.start();
  });
}
function hasOpacityCrossfade(node) {
  var _a;
  return ((_a = node.animationValues) == null ? void 0 : _a.opacityExit) !== void 0;
}
const defaultLayoutTransition = {
  duration: 0.45,
  ease: [0.4, 0, 0.1, 1]
};
function alignAxis(output, from, layout2) {
  output.max = calcLength(layout2) + (output.min = from.min);
}
function shouldAnimatePositionOnly(animationType, snapshot, layout2) {
  return animationType === "position" || animationType === "preserve-aspect" && !isNear(aspectRatio(snapshot), aspectRatio(layout2), 0.2);
}
function checkNodeWasScrollRoot(node) {
  var _a;
  return node !== node.root && ((_a = node.scroll) == null ? void 0 : _a.wasRoot);
}
const DocumentProjectionNode = /* @__PURE__ */ createProjectionNode({
  attachResizeListener: (ref, notify) => addDomEvent(ref, "resize", notify),
  measureScroll: () => {
    const scroll = measureDocumentScroll();
    const { body } = document;
    const style = body && getComputedStyle(body);
    if ((style == null ? void 0 : style.position) === "fixed") {
      const { left, top } = body.getBoundingClientRect();
      scroll.x || (scroll.x = Math.max(0, parseFloat(style.marginLeft) - left));
      scroll.y || (scroll.y = Math.max(0, parseFloat(style.marginTop) - top));
    }
    return scroll;
  },
  checkIsScrollRoot: () => true
});
const HTMLProjectionNode = /* @__PURE__ */ createProjectionNode({
  measureScroll: (instance) => ({
    x: instance.scrollLeft,
    y: instance.scrollTop
  }),
  defaultParent: () => {
    if (!rootProjectionNode.current) {
      const documentNode = new DocumentProjectionNode({});
      documentNode.mount(window);
      documentNode.setOptions({ layoutScroll: true });
      rootProjectionNode.current = documentNode;
    }
    return rootProjectionNode.current;
  },
  resetTransform: (instance, value) => {
    instance.style.transform = value !== void 0 ? value : "none";
  },
  checkIsScrollRoot: (instance) => window.getComputedStyle(instance).position === "fixed"
});
let hasTakenAnySnapshot = false;
const layoutOptions = ({ layout: layout2, layoutDependency, layoutAnchor }) => ({
  layout: layout2,
  layoutDependency,
  layoutAnchor,
  animationType: typeof layout2 === "string" ? layout2 : "both"
});
const switchLayoutId = (projection, layoutId) => {
  const { snapshot } = projection;
  const stack = projection.getStack();
  stack == null ? void 0 : stack.remove(projection);
  const lead = stack == null ? void 0 : stack.lead;
  if ((stack == null ? void 0 : stack.prevLead) === projection && lead.resumeFrom === projection)
    lead.resumeFrom = lead.currentAnimation = projection.resumingFrom = void 0;
  projection.options.layoutId = layoutId;
  if (!layoutId) {
    projection.needsShow = true;
    return;
  }
  projection.root.registerSharedNode(layoutId, projection);
  return () => {
    const { resumeFrom } = projection;
    if ((resumeFrom == null ? void 0 : resumeFrom.isPresent) !== false && projection.getStack().members.includes(resumeFrom)) {
      resumeFrom.hide();
      projection.resumeFrom = void 0;
      projection.snapshot = snapshot;
    }
  };
};
const nodeOf = ({ projection }) => (projection == null ? void 0 : projection.isMeasureOnly) ? void 0 : projection;
class MeasureLayoutWithContext extends reactExports.Component {
  /**
   * This only mounts projection nodes for components that
   * need measuring, we might want to do it for all components
   * in order to incorporate transforms
   */
  componentDidMount() {
    this.attach();
  }
  /**
   * Set a projection node up, when this mounts or when the node is made
   * later.
   */
  attach() {
    var _a, _b, _c;
    const { visualElement, layoutGroup, switchLayoutGroup, layoutId } = this.props;
    const projection = nodeOf(visualElement);
    globalProjectionState.hasEverUpdated = true;
    if (projection && projection !== this.node) {
      this.node = projection;
      (_a = layoutGroup.group) == null ? void 0 : _a.add(projection);
      layoutId && ((_b = switchLayoutGroup == null ? void 0 : switchLayoutGroup.register) == null ? void 0 : _b.call(switchLayoutGroup, projection));
      if (hasTakenAnySnapshot) {
        projection.root.didUpdate();
      }
      if (projection.options.layoutId !== layoutId)
        (_c = switchLayoutId(projection, layoutId)) == null ? void 0 : _c();
      projection.addEventListener("animationComplete", () => this.safeToRemove());
      projection.setOptions({
        ...layoutOptions(this.props),
        onExitComplete: () => this.safeToRemove()
      });
    }
  }
  getSnapshotBeforeUpdate(prevProps) {
    const { layoutDependency, layoutId, drag, isPresent } = this.props;
    this.attach();
    const projection = this.node;
    if (!projection)
      return null;
    projection.isPresent = isPresent;
    this.takeOver = prevProps.layoutId !== layoutId ? (projection.willUpdate(), switchLayoutId(projection, layoutId)) : void 0;
    projection.setOptions(layoutOptions(this.props));
    hasTakenAnySnapshot = true;
    if (drag || prevProps.layoutDependency !== layoutDependency || layoutDependency === void 0 || prevProps.isPresent !== isPresent) {
      projection.willUpdate();
    } else {
      this.safeToRemove();
    }
    if (prevProps.isPresent !== isPresent) {
      if (isPresent) {
        projection.promote();
      } else if (!projection.relegate()) {
        frame.postRender(() => {
          var _a;
          ((_a = projection.getStack()) == null ? void 0 : _a.members.length) || this.safeToRemove();
        });
      }
    }
    return null;
  }
  componentDidUpdate() {
    var _a;
    const projection = this.node;
    if (projection) {
      (_a = this.takeOver) == null ? void 0 : _a.call(this);
      projection.root.didUpdate();
      microtask.postRender(() => {
        if (!projection.currentAnimation && projection.isLead()) {
          this.safeToRemove();
        }
      });
    }
  }
  componentWillUnmount() {
    var _a, _b;
    const { layoutGroup, switchLayoutGroup: promoteContext } = this.props;
    const projection = this.node;
    hasTakenAnySnapshot = true;
    if (projection) {
      projection.scheduleCheckAfterUnmount();
      (_a = layoutGroup.group) == null ? void 0 : _a.remove(projection);
      (_b = promoteContext == null ? void 0 : promoteContext.deregister) == null ? void 0 : _b.call(promoteContext, projection);
      this.node = void 0;
    }
  }
  safeToRemove() {
    var _a, _b;
    (_b = (_a = this.props).safeToRemove) == null ? void 0 : _b.call(_a);
  }
  render() {
    return null;
  }
}
const layout = {
  layout: {
    ProjectionNode: HTMLProjectionNode,
    Lifecycle: MeasureLayoutWithContext
  }
};
export {
  layout
};
