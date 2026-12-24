/**
 * Lightweight core-only client bundle (<4KB min / <2KB gz) for telemetry + PoI
 * without CanvasRenderer, FragmentAssembler, or ShapeshifterMapper.
 */
export { BehaviorCollector } from './telemetry/collector';
export { PoiSolver, type PoiChallenge, type PoiSolution, type ChallengeLevel } from './poi/solver';
