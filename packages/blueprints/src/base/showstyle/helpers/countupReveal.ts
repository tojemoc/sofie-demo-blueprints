import { IBlueprintPiece, ICommonContext, PieceLifespan, TSR } from '@sofie-automation/blueprints-integration'

import { literal } from '../../../common/util.js'
import { TimelineBlueprintExt } from '../../studio/customTypes.js'
import { StudioConfig } from '../../studio/helpers/config.js'
import { CasparCGLayers } from '../../studio/layers.js'
import { getOutputLayerForSourceLayer, SourceLayer } from '../applyconfig/layers.js'

/**
 * PGM logo + elapsed-seconds counter — `gfx/logo-counter` HTML template on the
 * logo layer. Not in baseline: CG ADD starts hidden on the first DoubleBox Take
 * ({@link createCountupRevealPiece}) so headlines / L3D-mod never show it; a CG
 * UPDATE reveals it from the right at the wipe cover cut. Further UPDATEs carry
 * exact `seconds` values at the elapsed-time milestones below.
 */
export const PGM_COUNTUP_TEMPLATE = 'gfx/logo-counter'
/** Compatibility export for older imports; this is now a template path, not a media file. */
export const PGM_COUNTUP_FILE = PGM_COUNTUP_TEMPLATE

/** Reveal moments, measured from the first DoubleBox air cut. */
export const COUNTUP_MILESTONE_SECONDS = [100, 200, 300] as const
/** The template counts up for this long after each milestone UPDATE. */
export const COUNTUP_COUNTER_WINDOW_SECONDS = 5

/** Per-generation claim — one reveal per rundown, re-emitted when its owning segment regenerates. */
export interface CountupRevealClaim {
	claim(rundownId: string): boolean
	isRevealed(rundownId: string): boolean
	beginSegment(rundownId: string, segmentId: string): void
}

interface CountupRevealState {
	hasReveal: boolean
	revealSegmentId?: string
	currentSegmentId?: string
	claimedInCurrentSegment: boolean
}

/**
 * Fresh claim set for one generation. The first DoubleBox segment owns the reveal;
 * entering that same segment again means Core regenerated it, so its replacement
 * pieces must include the countup again. Other segments never receive a duplicate.
 */
export function createCountupRevealClaim(): CountupRevealClaim {
	const states = new Map<string, CountupRevealState>()
	const stateFor = (rundownId: string): CountupRevealState => {
		let state = states.get(rundownId)
		if (!state) {
			state = { hasReveal: false, claimedInCurrentSegment: false }
			states.set(rundownId, state)
		}
		return state
	}
	return {
		beginSegment(rundownId: string, segmentId: string): void {
			const state = stateFor(rundownId)
			state.currentSegmentId = segmentId
			state.claimedInCurrentSegment = false
		},
		claim(rundownId: string): boolean {
			const state = stateFor(rundownId)
			if (state.hasReveal && state.revealSegmentId !== state.currentSegmentId) return false
			if (state.claimedInCurrentSegment) return false
			state.hasReveal = true
			state.revealSegmentId = state.currentSegmentId
			state.claimedInCurrentSegment = true
			return true
		},
		isRevealed(rundownId: string): boolean {
			return states.get(rundownId)?.hasReveal === true
		},
	}
}

/** Rundown id for the active blueprint generation (set by {@link beginCountupRevealGeneration}). */
let activeCountupRevealGenerationRundownId: string | undefined

const countupRevealClaimsByRundownId = new Map<string, CountupRevealClaim>()

/** Start a fresh countup-reveal generation for this rundown (called from getRundown). */
export function beginCountupRevealGeneration(rundownId: string): void {
	countupRevealClaimsByRundownId.delete(rundownId)
	activeCountupRevealGenerationRundownId = rundownId
}

/** Shared claim for all segments in the current rundown generation. */
export function getCountupRevealClaimForGeneration(rundownId: string): CountupRevealClaim {
	if (activeCountupRevealGenerationRundownId !== rundownId) {
		beginCountupRevealGeneration(rundownId)
	}

	let claim = countupRevealClaimsByRundownId.get(rundownId)
	if (!claim) {
		claim = createCountupRevealClaim()
		countupRevealClaimsByRundownId.set(rundownId, claim)
	}
	return claim
}

/** Test helper — vitest shares the module between cases. */
export function resetCountupRevealGenerationForTests(): void {
	countupRevealClaimsByRundownId.clear()
	activeCountupRevealGenerationRundownId = undefined
}

type CountupTemplateTimelineObject = TimelineBlueprintExt<TSR.TimelineContentCCGTemplate>
type CountupTemplateKeyframes = NonNullable<CountupTemplateTimelineObject['keyframes']>

function countupTemplateContent(data: Record<string, unknown>): TSR.TimelineContentCCGTemplate {
	return {
		deviceType: TSR.DeviceType.CASPARCG,
		type: TSR.TimelineContentTypeCasparCg.TEMPLATE,
		templateType: 'html',
		name: PGM_COUNTUP_TEMPLATE,
		data,
		useStopCommand: true,
	}
}

function countupKeyframe(startMs: number, data: Record<string, unknown>): CountupTemplateKeyframes[number] {
	return {
		id: '',
		enable: { start: Math.max(0, Math.floor(startMs)) },
		content: countupTemplateContent(data),
	}
}

/** Reveal at `revealOffsetMs`, then send exact elapsed seconds at 100/200/300. */
function countupRevealKeyframes(revealOffsetMs = 0): CountupTemplateKeyframes {
	return [
		countupKeyframe(revealOffsetMs, { hidden: false, showCounter: false }),
		...COUNTUP_MILESTONE_SECONDS.map((seconds) =>
			countupKeyframe(revealOffsetMs + seconds * 1000, { seconds, showCounter: true })
		),
	]
}

/** Timeline object for the reveal copy or the pause-hold override. */
function countupTimelineObject(mode: 'reveal' | 'hold'): CountupTemplateTimelineObject {
	const hidden = mode === 'reveal'
	const priority = mode === 'hold' ? 4 : 2
	return literal<CountupTemplateTimelineObject>({
		id: '',
		enable: { while: 1 },
		layer: CasparCGLayers.CasparCGGraphicsLogo,
		priority,
		content: countupTemplateContent({
			hidden,
			showCounter: false,
			counterWindowSeconds: COUNTUP_COUNTER_WINDOW_SECONDS,
			...(mode === 'hold' ? { hold: true } : {}),
		}),
		...(mode === 'reveal' ? { keyframes: countupRevealKeyframes() } : {}),
	})
}

/** Shared piece factory for the reveal copy. */
function createCountupPiece(
	_context: ICommonContext,
	config: StudioConfig,
	partExternalId: string,
	mode: 'reveal',
	options?: { startMs?: number }
): IBlueprintPiece {
	const name = '360 countup'
	const startMs = Math.max(0, options?.startMs ?? 0)
	return literal<IBlueprintPiece>({
		enable: {
			start: startMs,
		},
		externalId: `${partExternalId}_countup_${mode}`,
		name,
		lifespan: PieceLifespan.OutOnRundownEnd,
		sourceLayerId: SourceLayer.Logo,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.Logo),
		content: {
			timelineObjects: [countupTimelineObject(mode)],
		},
		prerollDuration: config.casparcgLatency,
	})
}

/**
 * Add `gfx/logo-counter` hidden on first DoubleBox Take. On wiped Takes
 * {@link delayCountupRevealToWipeCut} moves the reveal UPDATE to the cover cut;
 * the template then animates in from the right.
 */
export function createCountupRevealPiece(
	context: ICommonContext,
	config: StudioConfig,
	partExternalId: string,
	options?: { startMs?: number }
): IBlueprintPiece {
	return createCountupPiece(context, config, partExternalId, 'reveal', options)
}

/**
 * Wiped first-DoubleBox: ADD the template from Take (piece stays at 0), but send
 * the reveal UPDATE and milestone schedule from the cover cut. The piece remains
 * relative to Take, so milestone keyframes must include the wipe offset.
 */
export function delayCountupRevealToWipeCut(
	pieces: IBlueprintPiece[],
	wipeCutPointMs: number,
	_config: StudioConfig
): void {
	const revealAtMs = Math.max(0, Math.floor(wipeCutPointMs))
	for (const piece of pieces) {
		if (!piece.externalId?.endsWith('_countup_reveal')) continue
		piece.enable = { start: 0 }
		for (const obj of piece.content.timelineObjects ?? []) {
			if (String(obj.layer) !== (CasparCGLayers.CasparCGGraphicsLogo as string)) continue
			const content = obj.content as TSR.TimelineContentCCGTemplate
			if (content.type !== TSR.TimelineContentTypeCasparCg.TEMPLATE) continue
			;(obj as CountupTemplateTimelineObject).keyframes = countupRevealKeyframes(revealAtMs)
		}
	}
}

/** externalId suffix for the hold piece (no `_countup_` substring — it must not look like the reveal copy). */
export const COUNTUP_HOLD_EXTERNAL_ID_SUFFIX = '_countuphold'

/**
 * Out-of-order navigation hold: a priority-4 copy of the same template carrying
 * `hold: true`. The template hides the counter and ignores later milestone data;
 * because this copy is OutOnRundownEnd, lower-priority sustain updates cannot
 * reanimate it for the rest of the rundown.
 */
export function createCountupHoldPiece(
	_context: ICommonContext,
	partExternalId: string,
	config: StudioConfig
): IBlueprintPiece {
	return literal<IBlueprintPiece>({
		enable: { start: 0 },
		externalId: `${partExternalId}${COUNTUP_HOLD_EXTERNAL_ID_SUFFIX}`,
		name: '360 countup (pause)',
		lifespan: PieceLifespan.OutOnRundownEnd,
		sourceLayerId: SourceLayer.CountupHold,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.CountupHold),
		content: {
			timelineObjects: [countupTimelineObject('hold')],
		},
		prerollDuration: config.casparcgLatency,
	})
}
