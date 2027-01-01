import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { createCartesianDiverPhysics, GEOM, PHYS_DEFAULTS } = createRequire(import.meta.url)('../app.js');

// 1. Boyle's Law & Pascal's Principle: air volume compresses strictly monotonically with pressure
{
  const sim = createCartesianDiverPhysics();
  const vZero = sim.computeAirFraction(0.0);
  const vCrit = sim.computeAirFraction(PHYS_DEFAULTS.pCrit);
  const vFull = sim.computeAirFraction(1.0);
  assert.ok(Math.abs(vZero - 0.72) < 1e-6, `Expected V0=0.72 at P=0, got ${vZero}`);
  assert.ok(vZero > vCrit && vCrit > vFull, 'Boyle air volume must decrease strictly as external pressure increases');
  assert.ok(vFull > 0.28 && vFull < 0.34, `Expected ~0.302 air fraction at full squeeze, got ${vFull}`);
}

// 2. Full squeeze dives diver cleanly to jar floor with pirouette spin; release emits micro-bubbles & surfaces to rest
{
  const sim = createCartesianDiverPhysics();
  sim.setState({ y: GEOM.yFloat, vy: 0, psi: 0, omega: 0, pExt: 0, clearBubbles: true });
  sim.beginSqueeze(0.96);
  let maxSpin = 0;
  for (let i = 0; i < 180; i++) {
    sim.step(1 / 60);
    maxSpin = Math.max(maxSpin, Math.abs(sim.state.omega));
  }
  assert.ok(sim.state.y < GEOM.yFloor + 0.06, `Diver must dive to jar floor under squeeze, got y=${sim.state.y}`);
  assert.ok(sim.state.airFrac < sim.vCrit, 'Compressed air pocket must be smaller than neutral-buoyancy critical volume');
  assert.ok(maxSpin > 0.35, `Helical tail reaction jet must induce pirouette spin, got maxSpin=${maxSpin}`);

  sim.endSqueeze();
  let sawBubbles = 0;
  for (let i = 0; i < 360; i++) {
    sim.step(1 / 60);
    sawBubbles = Math.max(sawBubbles, sim.countActiveBubbles());
  }
  assert.ok(sawBubbles >= 1, 'Releasing pressure must expel micro-bubbles from helical tail nozzle');
  assert.ok(Math.abs(sim.state.y - GEOM.yFloat) < 0.01, `Diver must return buoyantly to surface yFloat, got ${sim.state.y}`);
  assert.equal(sim.state.atRest, true, 'Diver must enter zero-drain atRest once settled at top meniscus');
}

// 3. Neutral-buoyancy hover lock converges smoothly to mid-column equilibrium (P ≈ P_crit, y ≈ yHover)
{
  const sim = createCartesianDiverPhysics();
  sim.setState({ y: GEOM.yFloor + 0.02, vy: 0, pExt: 0.9, clearBubbles: true });
  sim.setHoverLock(true);
  for (let i = 0; i < 420; i++) {
    sim.step(1 / 60);
  }
  assert.ok(Math.abs(sim.state.y - GEOM.yHover) < 0.02, `Expected mid-column hover near ${GEOM.yHover}, got ${sim.state.y}`);
  assert.ok(Math.abs(sim.state.pExt - PHYS_DEFAULTS.pCrit) < 0.03, `Expected P_ext near P_crit=${PHYS_DEFAULTS.pCrit}, got ${sim.state.pExt}`);
  assert.equal(sim.state.atRest, true, 'Stabilized neutral hover must settle cleanly to atRest');
}

// 4. Dive-pulse demo cycle & 60 rounds of rapid squeeze/drag/jump fuzzing produce zero NaN/Infinity
{
  const sim = createCartesianDiverPhysics();
  sim.triggerDivePulse();
  let minDepth = 1;
  for (let i = 0; i < 480; i++) {
    sim.step(1 / 60);
    minDepth = Math.min(minDepth, sim.state.y);
  }
  assert.ok(minDepth < -0.50, `Dive pulse cycle must dive deep into lower jar, got minDepth=${minDepth}`);
  assert.equal(sim.state.pulseActive, false, 'Dive pulse cycle must complete and release automatically');

  for (let k = 0; k < 60; k++) {
    sim.beginSqueeze((k % 10) * 0.11);
    sim.step(0.18); // large frame jump (> maxFrameDt clamp)
    sim.updateSqueeze(((k * 7) % 11) * 0.1);
    sim.step(0.016);
    sim.endSqueeze();
    sim.cycleTint();
    sim.step(0.033);
    for (const val of [sim.state.y, sim.state.vy, sim.state.psi, sim.state.omega, sim.state.pExt, sim.state.airFrac, sim.state.waterY]) {
      assert.ok(Number.isFinite(val), `Non-finite state value encountered at iteration ${k}`);
    }
  }
}

console.log('cartesian-diver state-test: ALL 4 HYDROSTATIC & BOYLE-LAW INVARIANTS PASS');
