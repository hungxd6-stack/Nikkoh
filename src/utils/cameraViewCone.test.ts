import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendCameraViewCone,
  CAMERA_CONE_APEX_DOT_RADIUS,
  CAMERA_CONE_GRADIENT_STOPS,
  canvasPointToNormalizedImagePoint,
  clearAllCameraViewCones,
  computeCameraViewConeGeometry,
  computeContainedImageRect,
  DEFAULT_CAMERA_CONE_FOV_DEG,
  isValidConeDrag,
  MIN_CONE_DRAG_DISTANCE_PX,
  normalizedImagePointToCanvasPoint,
  removeLastCameraViewCone,
} from './cameraViewCone';

test('computeContainedImageRect fits landscape, portrait, and square floorplans cleanly', () => {
  // Landscape 1600x800 in 400x300 container -> width 400, height 200, offsetY 50
  const landscape = computeContainedImageRect(400, 300, 1600, 800);
  assert.equal(landscape.offsetX, 0);
  assert.equal(landscape.offsetY, 50);
  assert.equal(landscape.drawWidth, 400);
  assert.equal(landscape.drawHeight, 200);

  // Portrait 600x1200 in 400x300 container -> height 300, width 150, offsetX 125
  const portrait = computeContainedImageRect(400, 300, 600, 1200);
  assert.equal(portrait.offsetX, 125);
  assert.equal(portrait.offsetY, 0);
  assert.equal(portrait.drawWidth, 150);
  assert.equal(portrait.drawHeight, 300);

  // Square 500x500 in 300x300 container -> exact fit
  const square = computeContainedImageRect(300, 300, 500, 500);
  assert.equal(square.offsetX, 0);
  assert.equal(square.offsetY, 0);
  assert.equal(square.drawWidth, 300);
  assert.equal(square.drawHeight, 300);
});

test('canvasPointToNormalizedImagePoint and normalizedImagePointToCanvasPoint round-trip and clamp', () => {
  const rect = { offsetX: 50, offsetY: 20, drawWidth: 200, drawHeight: 100 };

  const norm = canvasPointToNormalizedImagePoint(150, 70, rect);
  assert.equal(norm.x, 0.5);
  assert.equal(norm.y, 0.5);

  const back = normalizedImagePointToCanvasPoint(norm, rect);
  assert.equal(back.x, 150);
  assert.equal(back.y, 70);

  // Out-of-bounds clicks clamp strictly to [0, 1]
  const clampedLow = canvasPointToNormalizedImagePoint(-20, -10, rect);
  assert.deepEqual(clampedLow, { x: 0, y: 0 });
  const clampedHigh = canvasPointToNormalizedImagePoint(400, 300, rect);
  assert.deepEqual(clampedHigh, { x: 1, y: 1 });
});

test('computeCameraViewConeGeometry produces exact isosceles triangle with 45-degree apex across directions', () => {
  assert.equal(DEFAULT_CAMERA_CONE_FOV_DEG, 45);
  assert.equal(CAMERA_CONE_APEX_DOT_RADIUS, 4);

  const cases: Array<[number, number, number, number]> = [
    [100, 100, 200, 100], // 0 deg (right)
    [100, 100, 100, 200], // 90 deg (down)
    [120, 80, 190, 150], // 45 deg (down-right)
    [250, 220, 140, 110], // -135 deg (up-left)
  ];

  const expectedTanHalfFov = Math.tan(((45 / 2) * Math.PI) / 180);

  for (const [x1, y1, x2, y2] of cases) {
    const g = computeCameraViewConeGeometry(x1, y1, x2, y2);
    const expectedL = Math.hypot(x2 - x1, y2 - y1);
    const expectedTheta = Math.atan2(y2 - y1, x2 - x1);

    assert.equal(g.originX, x1);
    assert.equal(g.originY, y1);
    assert.ok(Math.abs(g.length - expectedL) < 1e-9);
    assert.ok(Math.abs(g.angleRad - expectedTheta) < 1e-9);

    // Midpoint of base must equal target (x2, y2)
    const midX = (g.leftX + g.rightX) / 2;
    const midY = (g.leftY + g.rightY) / 2;
    assert.ok(Math.abs(midX - x2) < 1e-9);
    assert.ok(Math.abs(midY - y2) < 1e-9);

    // Isosceles: distance from apex to left corner equals distance to right corner
    const sideLeft = Math.hypot(g.leftX - x1, g.leftY - y1);
    const sideRight = Math.hypot(g.rightX - x1, g.rightY - y1);
    assert.ok(Math.abs(sideLeft - sideRight) < 1e-9);

    // Base width = 2 * L * tan(22.5°)
    const baseWidth = Math.hypot(g.rightX - g.leftX, g.rightY - g.leftY);
    assert.ok(Math.abs(baseWidth - 2 * expectedL * expectedTanHalfFov) < 1e-9);

    // Base vector must be perpendicular to sightline vector
    const dot = (x2 - x1) * (g.rightX - g.leftX) + (y2 - y1) * (g.rightY - g.leftY);
    assert.ok(Math.abs(dot) < 1e-7);
  }
});

test('isValidConeDrag enforces minimum swipe distance threshold', () => {
  assert.equal(MIN_CONE_DRAG_DISTANCE_PX, 8);
  assert.equal(isValidConeDrag(10, 10, 12, 12), false); // ~2.83px
  assert.equal(isValidConeDrag(10, 10, 17, 10), false); // 7px
  assert.equal(isValidConeDrag(10, 10, 18, 10), true); // 8px
  assert.equal(isValidConeDrag(10, 10, 60, 40), true);
});

test('CAMERA_CONE_GRADIENT_STOPS matches required vivid-red to transparent-blue specification', () => {
  assert.deepEqual(CAMERA_CONE_GRADIENT_STOPS, [
    { offset: 0, color: 'rgba(220, 38, 38, 0.92)' },
    { offset: 0.5, color: 'rgba(220, 38, 38, 0.35)' },
    { offset: 1, color: 'rgba(191, 219, 254, 0.05)' },
  ]);
});

test('cone list helpers support append, redraw last cone, and clear all markings', () => {
  const cone1 = {
    id: 'c1',
    origin: { x: 0.2, y: 0.3 },
    target: { x: 0.5, y: 0.3 },
    fovDegrees: 45,
  };
  const cone2 = {
    id: 'c2',
    origin: { x: 0.7, y: 0.8 },
    target: { x: 0.4, y: 0.5 },
    fovDegrees: 45,
  };

  const withOne = appendCameraViewCone([], cone1);
  assert.equal(withOne.length, 1);

  const withTwo = appendCameraViewCone(withOne, cone2);
  assert.equal(withTwo.length, 2);

  // Vẽ lại hướng nhìn removes the most recently drawn cone
  const afterRedraw = removeLastCameraViewCone(withTwo);
  assert.equal(afterRedraw.length, 1);
  assert.equal(afterRedraw[0].id, 'c1');

  // Xóa hết đánh dấu clears everything back to original floorplan
  const afterClear = clearAllCameraViewCones();
  assert.deepEqual(afterClear, []);
});
