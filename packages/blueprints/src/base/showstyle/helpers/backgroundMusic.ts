import { IBlueprintPiece, ICommonContext, PieceLifespan, TSR } from '@sofie-automation/blueprints-integration'

import { SiyfosSourceConfig } from '../../../$schemas/generated/main-studio-config.js'
import { SomeObject } from '../../../common/definitions/objects.js'
import { literal } from '../../../common/util.js'
import { TimelineBlueprintExt } from '../../studio/customTypes.js'
import { AudioSourceType, StudioConfig, VisionMixerDevice } from '../../studio/helpers/config.js'
import { CasparCGLayers, VMixLayers } from '../../studio/layers.js'
import { getOutputLayerForSourceLayer, SourceLayer } from '../applyconfig/layers.js'
import { createDualChannelAudioBedTimelineObjects } from './audioBedTimeline.js'
import { createMediaFileExpectedPackage, toCasparPlayPath } from './mediaPackages.js'
import { RundownMetadata } from './metadata.js'
import { usesVmixProgram } from './visionMixer.js'

/** A-block background music (loops through rundown). */
export const BG_MUSIC_A_FILE = 'loops/bg_music_a'

/** C-block background music (from Šport segment onward). */
export const BG_MUSIC_C_FILE = 'loops/bg_music_c'

/** RE piece type declaring the active bed from its part onward (`fileName` picks the bed file). */
export const BG_MUSIC_PIECE_OBJECT_TYPE = 'bg-music'

/** Koliska: louder sting at the start of each bed, then duck to underscore over 2s. */
export const KOLISKA_HIT_DURATION_MS = 2000
export const KOLISKA_HIT_VOLUME = 1
export const KOLISKA_BED_VOLUME = 0.45

/** vMix studios play the kolíska beds on vMix inputs (`vmixProgram.bedAInput` / `bedCInput`) — Caspar stays silent. */
export function casparOwnsMusicBeds(config: StudioConfig): boolean {
	return config.visionMixer.type !== VisionMixerDevice.VMix
}

/** Kolíska hit-then-duck mixer keyframes for the Caspar audio beds (Caspar-PGM path only). */
function koliskaMixerKeyframes(): NonNullable<TimelineBlueprintExt<TSR.TimelineContentCCGMedia>['keyframes']> {
	return [
		{
			id: '',
			enable: { start: KOLISKA_HIT_DURATION_MS },
			content: {
				deviceType: TSR.DeviceType.CASPARCG,
				type: TSR.TimelineContentTypeCasparCg.MEDIA,
				mixer: {
					volume: KOLISKA_BED_VOLUME,
				},
			},
		},
	]
}

export type VmixBed = 'A' | 'C'

/** Map a `bg-music` piece file (`loops/bg_music_a.wav` / `bg_music_c`) to its vMix bed input. */
export function bgMusicBedForFileName(fileName: string | undefined): VmixBed | undefined {
	const base = toCasparPlayPath((fileName ?? '').trim()).toLowerCase()
	const letter = base.match(/bg_music_([a-z])\b/)?.[1]
	return letter === 'a' ? 'A' : letter === 'c' ? 'C' : undefined
}

/**
 * The bed a part's `bg-music` piece declares — last one wins when a part
 * carries several. `bed` is undefined for files that match no vMix bed input
 * (Caspar still plays the file; vMix can't, so no switch is emitted there).
 */
export function bgMusicDeclarationForObjects(
	objects: readonly SomeObject[]
): { fileName: string; bed?: VmixBed } | undefined {
	for (let i = objects.length - 1; i >= 0; i--) {
		const obj = objects[i]
		if (obj.objectType?.trim().toLowerCase() !== BG_MUSIC_PIECE_OBJECT_TYPE) continue
		const attrs = obj.attributes as { fileName?: unknown } | undefined
		const fileName =
			(typeof attrs?.fileName === 'string' && attrs.fileName.trim()) ||
			(typeof obj.clipName === 'string' && obj.clipName.trim()) ||
			''
		if (!fileName) continue
		return { fileName, bed: bgMusicBedForFileName(fileName) }
	}
	return undefined
}

/**
 * The bed a segment's parts declare — last declaring part in order wins.
 * Scans raw ingest payloads (RE `pieceType`/`objectType`), so it works at
 * getRundown time before convertIngestData runs.
 */
export function declaredVmixBedForIngestSegment(segment: {
	parts?: ReadonlyArray<{ float?: boolean; payload?: unknown }>
}): VmixBed | undefined {
	let bed: VmixBed | undefined
	for (const part of segment.parts ?? []) {
		const payload = part.payload as
			{ float?: boolean; skip?: boolean; pieces?: ReadonlyArray<Record<string, unknown>> } | undefined
		if (payload?.float || payload?.skip) continue
		// Last usable declaration in the part wins — same rule as
		// bgMusicDeclarationForObjects on converted objects (an unmapped last
		// file shadows the part's earlier pieces).
		for (let i = (payload?.pieces?.length ?? 0) - 1; i >= 0; i--) {
			const piece = payload?.pieces?.[i]
			const rawType = piece?.objectType ?? piece?.pieceType
			const type = typeof rawType === 'string' ? rawType.trim().toLowerCase() : ''
			if (type !== BG_MUSIC_PIECE_OBJECT_TYPE) continue
			const attrs = piece?.attributes as { fileName?: unknown } | undefined
			const fileName =
				(typeof attrs?.fileName === 'string' && attrs.fileName) ||
				(typeof piece?.clipName === 'string' ? piece.clipName : undefined)
			if (!fileName) continue
			bed = bgMusicBedForFileName(fileName) ?? bed
			break
		}
	}
	return bed
}

const VMIX_BED_LAYERS: Record<VmixBed, { input: VMixLayers; audio: VMixLayers }> = {
	A: { input: VMixLayers.VMixBedA, audio: VMixLayers.VMixBedAAudio },
	C: { input: VMixLayers.VMixBedC, audio: VMixLayers.VMixBedCAudio },
}

/** vMix AUDIO volume for the kolíska beds — studio `vmixProgram.bedVolume` (0–100, default 70). */
export function getVmixBedVolume(config: StudioConfig): number {
	const raw = config.vmixProgram?.bedVolume
	if (typeof raw === 'number' && Number.isFinite(raw)) {
		return Math.min(100, Math.max(0, Math.round(raw)))
	}
	return 70
}

/** Whether wipes rewind the active bed to 0 at the sting end — studio `vmixProgram.restartBedsAfterWipe` (default true). */
export function restartBedsAfterWipe(config: StudioConfig): boolean {
	return config.vmixProgram?.restartBedsAfterWipe !== false
}

/** Whether wipes hold the active bed down while the sting SFX plays — studio `vmixProgram.duckBedsDuringWipe` (default true). */
export function duckBedsDuringWipe(config: StudioConfig): boolean {
	return config.vmixProgram?.duckBedsDuringWipe !== false
}

/** Loud volume a vMix bed ramps up to right after each reset — `vmixProgram.bedHitVolume` (0–100, default 100). */
export function getVmixBedHitVolume(config: StudioConfig): number {
	const raw = config.vmixProgram?.bedHitVolume
	if (typeof raw === 'number' && Number.isFinite(raw)) {
		return Math.min(100, Math.max(0, Math.round(raw)))
	}
	return 100
}

/** SetVolumeFade length for the ramp up to hit volume — `vmixProgram.bedRampUpMs` (default 0 = starts at hit volume, no fade-up). */
export function getVmixBedRampUpMs(config: StudioConfig): number {
	const raw = config.vmixProgram?.bedRampUpMs
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0
}

/** Hold at hit volume before fading down — `vmixProgram.bedHitHoldMs` (default 1000). */
export function getVmixBedHitHoldMs(config: StudioConfig): number {
	const raw = config.vmixProgram?.bedHitHoldMs
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 1000
}

/** SetVolumeFade length for the hit → bed-volume fade — `vmixProgram.bedRampDownMs` (default 1000). */
export function getVmixBedRampDownMs(config: StudioConfig): number {
	const raw = config.vmixProgram?.bedRampDownMs
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 1000
}

/** Default SFX audio start per wipe file (ms from stinger start — measured on the studio files). */
const WIPE_SFX_START_DEFAULTS = {
	wipe: 400,
	wipe_sjv: 40,
	wipe_sport: 0,
	wipe_pocasie: 40,
} as const

/**
 * Offset into the wipe file where its audio SFX actually starts — `vmixProgram.wipeSfxStartMs`.
 * Beds stay live until this point and mute only for the SFX window (a mute at Take
 * left dead air while the stinger's first frames are still silent).
 */
export function getWipeSfxStartMs(config: StudioConfig, wipeFile: string | undefined): number {
	const basename = (wipeFile ?? '')
		.replace(/^.*[/\\]/, '')
		.replace(/\.[^.]*$/, '')
		.toLowerCase()
	// Longest keys first so wipe_sjv does not fall through to bare `wipe`.
	const key = (Object.keys(WIPE_SFX_START_DEFAULTS) as Array<keyof typeof WIPE_SFX_START_DEFAULTS>)
		.sort((a, b) => b.length - a.length)
		.find((candidate) => basename.includes(candidate))
	const raw = key ? config.vmixProgram?.wipeSfxStartMs?.[key] : undefined
	return typeof raw === 'number' && Number.isFinite(raw)
		? Math.max(0, Math.floor(raw))
		: key
			? WIPE_SFX_START_DEFAULTS[key]
			: WIPE_SFX_START_DEFAULTS.wipe
}

/** INPUT `playing:true` object for a vMix kolíska bed input. `restart` is a per-part truthy key — RESTART_INPUT fires on value change, restarting the track at its opening. */
function vmixBedPlayObject(
	bed: VmixBed,
	enable: TimelineBlueprintExt['enable'],
	priority: number,
	restart?: string
): TimelineBlueprintExt<TSR.TimelineContentVMixInput> {
	return literal<TimelineBlueprintExt<TSR.TimelineContentVMixInput>>({
		id: '',
		enable,
		layer: VMIX_BED_LAYERS[bed].input,
		priority,
		content: {
			deviceType: TSR.DeviceType.VMIX,
			type: TSR.TimelineContentTypeVMix.INPUT,
			playing: true,
			loop: true,
			...(restart ? { restart } : {}),
		},
	})
}

/**
 * AUDIO object for a vMix kolíska bed input. Beds ride bus B + Master
 * (`audioBuses: 'M,B'` — A is the ILU/SYN bus in the studio preset).
 */
function vmixBedAudioObject(
	bed: VmixBed,
	enable: TimelineBlueprintExt['enable'],
	priority: number,
	content: Partial<TSR.TimelineContentVMixAudio>
): TimelineBlueprintExt<TSR.TimelineContentVMixAudio> {
	return literal<TimelineBlueprintExt<TSR.TimelineContentVMixAudio>>({
		id: '',
		enable,
		layer: VMIX_BED_LAYERS[bed].audio,
		priority,
		content: {
			deviceType: TSR.DeviceType.VMIX,
			type: TSR.TimelineContentTypeVMix.AUDIO,
			audioBuses: 'M,B',
			...content,
		},
	})
}

/**
 * Restart envelope for an audible vMix bed: jump to `bedHitVolume` (the fade-up
 * is `bedRampUpMs`, default 0 — the bed restarts at the hit level), hold
 * `bedHitHoldMs`, then fade down to `bedVolume` over `bedRampDownMs`.
 * Called on every bed (re)start — first Take, wipe unmute, A/C swap.
 */
function vmixBedRestartEnvelope(
	config: StudioConfig,
	bed: VmixBed,
	startMs: number,
	priority: number
): TimelineBlueprintExt<TSR.TimelineContentVMixAudio>[] {
	const rampUpMs = getVmixBedRampUpMs(config)
	const holdMs = getVmixBedHitHoldMs(config)
	return [
		vmixBedAudioObject(bed, { start: startMs, duration: rampUpMs + holdMs }, priority, {
			muted: false,
			volume: getVmixBedHitVolume(config),
			fade: rampUpMs,
		}),
		// muted must be explicit — TSR only emits AUDIO_ON for a defined false.
		vmixBedAudioObject(bed, { start: startMs + rampUpMs + holdMs }, priority, {
			muted: false,
			volume: getVmixBedVolume(config),
			fade: getVmixBedRampDownMs(config),
		}),
	]
}

/** vMix studios always carry the bed inputs (`vmixProgram.bedAInput` / `bedCInput`); mappings are emitted for every vMix studio. */
function hasVmixBeds(config: StudioConfig): boolean {
	return config.visionMixer.type === VisionMixerDevice.VMix
}

/**
 * Which kolíska bed each segment owns — derived from editorial position, not
 * generation order: A until the first C-named segment (Šport / Počasie /
 * Záver+Avízo), then C onwards through the Outro mute. Segments are recorded
 * by externalId with their ingest rank, so a lone segment regenerated by an
 * NRCS update still resolves against the segments before it — regenerating
 * Počasie keeps C, regenerating an early story gets A.
 */
interface VmixBedGenerationState {
	segments: Map<string, { rank: number; order: number; name: string; declaresBed?: VmixBed }>
	currentBed: VmixBed
	nextOrder: number
}
const vmixBedGenerationByRundownId = new Map<string, VmixBedGenerationState>()

/** Fresh slate for a full rundown regeneration, seeded with the ingest segment order (called from getRundown). */
export function beginVmixBedGeneration(
	rundownId: string,
	segments: ReadonlyArray<{ externalId: string; rank: number; name: string; declaresBed?: VmixBed }>
): void {
	const state: VmixBedGenerationState = { segments: new Map(), currentBed: 'A', nextOrder: 0 }
	vmixBedGenerationByRundownId.set(rundownId, state)
	seedVmixBedSegments(state, segments)
}

function seedVmixBedSegments(
	state: VmixBedGenerationState,
	segments: ReadonlyArray<{ externalId: string; rank: number; name: string; declaresBed?: VmixBed }>,
	keepExistingDeclarations = false
): void {
	for (const seg of [...segments].sort((a, b) => a.rank - b.rank)) {
		const existing = state.segments.get(seg.externalId)
		if (existing) {
			// The persisted snapshot is authoritative for rank — a reordered
			// story must not resolve against stale warm-state. order/name are
			// generation bookkeeping, not editorial position: keep them. On
			// snapshot restore keep declarations live generation recorded — the
			// snapshot only catches up at the next getRundown, so an edited
			// segment's newer declaration would otherwise be clobbered.
			existing.rank = seg.rank
			if (!keepExistingDeclarations) existing.declaresBed = seg.declaresBed
		} else {
			state.segments.set(seg.externalId, {
				rank: seg.rank,
				order: state.nextOrder++,
				name: seg.name,
				declaresBed: seg.declaresBed,
			})
		}
	}
}

/**
 * Rehydrate segment history persisted on the rundown (privateData) — Core can
 * regenerate a single segment after a worker restart, and without predecessors
 * a Počasie regen would silently resolve the default A bed.
 */
export function restoreVmixBedHistoryForGeneration(
	rundownId: string,
	segments: RundownMetadata['vmixBedSegments']
): void {
	if (!segments?.length) {
		return
	}
	let state = vmixBedGenerationByRundownId.get(rundownId)
	if (!state) {
		state = { segments: new Map(), currentBed: 'A', nextOrder: 0 }
		vmixBedGenerationByRundownId.set(rundownId, state)
	}
	seedVmixBedSegments(state, segments, true)
}

/**
 * Called from `generateParts` with the segment identity so part-level pieces
 * know the active bed. `declaredBed` is the bed the segment's own `bg-music`
 * pieces declare (last declaring part wins) — it persists for later segments
 * but does NOT decide this segment's starting bed (its parts switch at their
 * own declaration via {@link setVmixBedForPartGeneration}). `sportFallbackC`
 * is the Šport no-declaration fallback: its C piece lands on the first
 * wipe-bearing part, so the whole segment resolves C — recorded as
 * `declaresBed` so successors and snapshots agree.
 */
export function setVmixActiveBedForGeneration(
	rundownId: string,
	segmentExternalId: string | undefined,
	segmentName: string,
	rank?: number,
	declaredBed?: VmixBed,
	sportFallbackC = false
): void {
	let state = vmixBedGenerationByRundownId.get(rundownId)
	if (!state) {
		state = { segments: new Map(), currentBed: 'A', nextOrder: 0 }
		vmixBedGenerationByRundownId.set(rundownId, state)
	}
	const existing = state.segments.get(segmentExternalId ?? segmentName)
	const record = {
		// Segments without a rank sort after ranked ones; rank ties keep
		// first-seen order (test fixtures give every segment rank 0).
		rank: rank ?? existing?.rank ?? Number.MAX_SAFE_INTEGER,
		order: existing?.order ?? state.nextOrder++,
		name: segmentName,
		declaresBed: declaredBed ?? (sportFallbackC ? 'C' : undefined),
	}
	state.segments.set(segmentExternalId ?? segmentName, record)

	const ordered = [...state.segments.values()].sort((a, b) => a.rank - b.rank || a.order - b.order)
	// Explicit switch model: `bg-music` pieces declare the bed at their part
	// (`bg_music_c` → C onward). Once any earlier segment declared a bed,
	// explicit switches own the rest of the rundown — the C-named block
	// (Šport / Počasie / Záver+Avízo) is only the fallback for rundowns
	// carrying no declarations yet: C ONWARDS by name-position alone, never
	// generation order, so stories added or moved inside the C block cannot
	// resolve A and a lone regenerated segment cannot bake an A restart into
	// its wipes.
	const earlier = ordered.slice(0, ordered.indexOf(record))
	const earlierDeclared = earlier.some((seg) => seg.declaresBed)
	let bed: VmixBed = 'A'
	for (const seg of earlier) {
		if (seg.declaresBed) bed = seg.declaresBed
		else if (!earlierDeclared && isCBlockSegmentName(seg.name)) bed = 'C'
	}
	if (!earlierDeclared && isCBlockSegmentName(record.name)) bed = 'C'
	// The fallback C piece switches on this segment's first wipe-bearing part —
	// every wipe mute it carries may target C.
	if (sportFallbackC) bed = 'C'
	state.currentBed = bed
}

/**
 * A `bg-music` piece switches the bed at its own part — called during
 * per-part generation so the declaring part's (and later parts') wipe mutes
 * already target the new bed.
 */
export function setVmixBedForPartGeneration(rundownId: string | undefined, bed: VmixBed): void {
	if (rundownId === undefined) return
	const state = vmixBedGenerationByRundownId.get(rundownId)
	if (state) {
		state.currentBed = bed
	}
}

export function getVmixActiveBedForGeneration(rundownId: string | undefined): VmixBed {
	return (rundownId !== undefined && vmixBedGenerationByRundownId.get(rundownId)?.currentBed) || 'A'
}

/** Test helper — vitest shares the module between cases. */
export function resetVmixBedGenerationForTests(): void {
	vmixBedGenerationByRundownId.clear()
}

/** vMix moderator mic input — `vmixProgram.micInput` (0 = mic ducking disabled). */
export function getVmixMicInput(config: StudioConfig): number {
	const raw = config.vmixProgram?.micInput
	return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
}

/** Delay into SYN / Intro / Outro before the mic ramps down — `vmixProgram.micRampDelayMs` (default 150). */
export function getVmixMicRampDelayMs(config: StudioConfig): number {
	const raw = config.vmixProgram?.micRampDelayMs
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 150
}

/** SetVolumeFade length for the mic ramp — `vmixProgram.micRampMs` (default 150). */
export function getVmixMicRampMs(config: StudioConfig): number {
	const raw = config.vmixProgram?.micRampMs
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 150
}

/**
 * Baseline mic-on state for vMix studios — keeps the moderator mic live at full
 * volume on Master whenever no SYN / Intro / Outro piece is ramping it down.
 * Emitted into the rundown baseline (while:1, priority 0).
 */
export function createVmixMicBaselineAudioObject(
	config: StudioConfig
): TimelineBlueprintExt<TSR.TimelineContentVMixAudio> | undefined {
	if (getVmixMicInput(config) <= 0) return undefined
	return literal<TimelineBlueprintExt<TSR.TimelineContentVMixAudio>>({
		id: '',
		enable: { while: 1 },
		layer: VMixLayers.VMixMicAudio,
		priority: 0,
		content: {
			deviceType: TSR.DeviceType.VMIX,
			type: TSR.TimelineContentTypeVMix.AUDIO,
			muted: false,
			volume: 100,
			fade: getVmixMicRampMs(config),
			audioBuses: 'M',
		},
	})
}

/**
 * Mic ramp-down for SYN / Intro / Outro — `startMs` is where the countdown begins
 * (Take-relative); the actual fade starts `micRampDelayMs` later so a finishing
 * syllable lands, then fades volume to 0 over `micRampMs`. When the piece ends the
 * baseline object restores volume 100.
 */
export function createVmixMicRampDownTimelineObjects(
	config: StudioConfig,
	startMs: number,
	priority: number
): TimelineBlueprintExt<TSR.TimelineContentVMixAudio>[] {
	if (getVmixMicInput(config) <= 0) return []
	return [
		literal<TimelineBlueprintExt<TSR.TimelineContentVMixAudio>>({
			id: '',
			enable: { start: startMs + getVmixMicRampDelayMs(config) },
			layer: VMixLayers.VMixMicAudio,
			priority,
			content: {
				deviceType: TSR.DeviceType.VMIX,
				type: TSR.TimelineContentTypeVMix.AUDIO,
				muted: false,
				volume: 0,
				fade: getVmixMicRampMs(config),
				audioBuses: 'M',
			},
		}),
	]
}

/**
 * Kolíska bed A starter — OutOnRundownEnd piece inserted into the taken part by
 * `onTake` on the first Take and armed into every nexted part by `onSetAsNext`
 * (same pattern as the vMix recording piece). The bed must not play from
 * Activate/Rehearsal — it begins exactly when the first part goes on air.
 */
export const BG_MUSIC_A_START_EXTERNAL_ID = 'first_take_bg_music_a'

export function createBackgroundMusicStartPiece(context: ICommonContext, config: StudioConfig): IBlueprintPiece {
	return literal<IBlueprintPiece>({
		enable: { start: 0 },
		externalId: BG_MUSIC_A_START_EXTERNAL_ID,
		name: 'BG music A (first Take)',
		lifespan: PieceLifespan.OutOnRundownEnd,
		sourceLayerId: SourceLayer.AudioBed,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.AudioBed),
		content: {
			fileName: BG_MUSIC_A_FILE,
			timelineObjects: casparOwnsMusicBeds(config)
				? createDualChannelAudioBedTimelineObjects(BG_MUSIC_A_FILE, {
						volume: KOLISKA_HIT_VOLUME,
						priority: 0,
						keyframes: koliskaMixerKeyframes(),
					})
				: (['A', 'C'] as const)
						.filter(() => hasVmixBeds(config))
						.flatMap((bed) => [
							...(bed === 'A' ? [vmixBedPlayObject('A', { while: 1 }, 0)] : []),
							// Constant state — this piece is re-armed into every nexted part,
							// so time-bounded envelope objects would replay on every Take.
							// The first-Take hit is a separate one-shot piece (see below).
							vmixBedAudioObject(
								bed,
								{ while: 1 },
								0,
								bed === 'A' ? { muted: false, volume: getVmixBedVolume(config) } : { muted: true }
							),
						]),
		},
		expectedPackages: !casparOwnsMusicBeds(config)
			? []
			: [
					createMediaFileExpectedPackage(
						context,
						BG_MUSIC_A_FILE,
						[CasparCGLayers.CasparCGAudioBed, CasparCGLayers.CasparCGAudioBedPgm],
						{ includeSideEffects: true }
					),
				],
		prerollDuration: config.casparcgLatency,
	})
}

/**
 * One-shot kolíska hit for the very first Take — WithinPart piece inserted by
 * `onTake` only when `bgMusicAStarted` is not yet set (the re-armed start piece
 * would replay this envelope on every Take otherwise). Priority 1.8: below the
 * mute pieces (2) so a wiped first Take still ducks under the SFX.
 */
export function createBackgroundMusicHitPiece(config: StudioConfig): IBlueprintPiece | undefined {
	if (casparOwnsMusicBeds(config)) return undefined
	return literal<IBlueprintPiece>({
		enable: { start: 0 },
		externalId: 'first_take_bg_music_hit',
		name: 'BG music hit (first Take)',
		lifespan: PieceLifespan.WithinPart,
		sourceLayerId: SourceLayer.BgMusicHit,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.BgMusicHit),
		content: {
			fileName: BG_MUSIC_A_FILE,
			timelineObjects: [
				// Seek-0 restart rides this one-shot piece — the vMix input may be
				// mid-loop from a rehearsal. A restart key on the re-armed start
				// piece would re-fire RESTART_INPUT every time a wipe's unmute
				// object yielded the layer back.
				vmixBedPlayObject('A', { start: 0 }, 1.8, 'first_take_bg_music_a'),
				...vmixBedRestartEnvelope(config, 'A', 0, 1.8),
			],
		},
		expectedPackages: [],
	})
}

/** Brief EMPTY pulse that makes Caspar re-PLAY the bed at 0 when wipe ducking is off but restart is on. */
const CASPAR_BED_RESTART_EMPTY_MS = 40

function createCasparWipeBedTimelineObjects(
	activeBed: VmixBed,
	enable: TimelineBlueprintExt['enable'] | undefined,
	restoreAtMs: number,
	duck: boolean,
	restart: boolean
): TimelineBlueprintExt<TSR.TimelineContentCCGMedia>[] {
	if (!enable || (!duck && !restart)) return []
	if (restart) {
		let restartEnable = enable
		if (!duck) {
			const start = Math.max(0, restoreAtMs - CASPAR_BED_RESTART_EMPTY_MS)
			restartEnable = { start, duration: restoreAtMs - start }
		}
		return createDualChannelAudioBedTimelineObjects('EMPTY', {
			priority: 2,
			enable: restartEnable,
		})
	}
	return createDualChannelAudioBedTimelineObjects(activeBed === 'C' ? BG_MUSIC_C_FILE : BG_MUSIC_A_FILE, {
		volume: 0,
		priority: 2,
		enable,
	})
}

/**
 * Mute LED+PGM kolíska beds (A and C) while an overlay owns the soundtrack.
 * Priority 2 beats the C-bed (1) and the first-Take A-bed (0).
 *
 * Outro mute is OutOnRundownEnd so beds stay quiet after the jingle (no restart).
 * Intro mute is WithinPart so the first DoubleBox reveal can bring audio back.
 * Wipe ducking/restarting is controlled by `vmixProgram.duckBedsDuringWipe` and
 * `vmixProgram.restartBedsAfterWipe`.
 */
export function createBackgroundMusicMutePiece(
	config: StudioConfig,
	partExternalId: string,
	label: 'Intro' | 'Outro' | 'Wipe',
	durationMs?: number,
	wipeFile?: string,
	activeBed: VmixBed = 'A',
	sfxDelayMs = 0
): IBlueprintPiece {
	const persistAfterPart = label === 'Outro'
	const prerollMs = config.casparcgLatency
	// Wipe mute piece prerolls for LOADBG; object enable must stay Take-relative through
	// the sting tail (start 0 would end prerollMs early and let bg_music_c bleed under SFX).
	// Piece enable.duration includes preroll so Sofie does not truncate the offset object.
	// Beds stay live until the stinger's SFX actually starts (each wipe file's audio
	// kicks in at its own offset — a mute at Take left dead air under the silent head).
	// sfxDelayMs shifts the audible start later (vMix stingers fire after Take).
	const sfxStartMs =
		label === 'Wipe' && durationMs !== undefined
			? Math.min(sfxDelayMs + getWipeSfxStartMs(config, wipeFile), durationMs)
			: 0
	const muteWindowMs = durationMs !== undefined ? Math.max(0, durationMs - sfxStartMs) : 0
	const timelineEnable =
		durationMs !== undefined && !persistAfterPart && muteWindowMs > 0
			? { start: label === 'Wipe' ? prerollMs + sfxStartMs : 0, duration: muteWindowMs }
			: undefined
	const restoreAtMs = prerollMs + (durationMs ?? 0)
	// An SFX offset that swallows the wipe leaves no behavior window at all.
	const wipeWindowActive = label === 'Wipe' && muteWindowMs > 0
	const restartAfterWipe = wipeWindowActive && restartBedsAfterWipe(config)
	const duckDuringWipe = wipeWindowActive && duckBedsDuringWipe(config)
	// vMix beds restart via a seek-0 INPUT object at the unmute instant — the piece
	// needs a tail covering the seek + the hit→fade-down envelope objects.
	// Caspar restarts via the EMPTY→bed media diff, no tail needed.
	const restartTailMs =
		restartAfterWipe && !casparOwnsMusicBeds(config)
			? getVmixBedRampUpMs(config) + getVmixBedHitHoldMs(config) + 300
			: 0
	const pieceDurationMs =
		durationMs !== undefined && !persistAfterPart
			? label === 'Wipe'
				? prerollMs + durationMs + restartTailMs
				: durationMs
			: undefined
	const vmixMuteEnable = timelineEnable
	// Gate on the same predicate as the baseline mic volume-100 object
	// (`usesVmixProgram` → getVMixProgramBaseline): on a vMix studio without the
	// program path the baseline never restores the mic, so ramping here would
	// leave the presenter's mic at 0 after the part ends.
	const micRampObjects =
		usesVmixProgram(config) && (label === 'Intro' || label === 'Outro')
			? createVmixMicRampDownTimelineObjects(config, prerollMs, 2)
			: []
	return literal<IBlueprintPiece>({
		enable: {
			start: 0,
			...(pieceDurationMs !== undefined ? { duration: pieceDurationMs } : {}),
		},
		externalId: `${partExternalId}_bg_music_mute`,
		name: `BG music mute (${label})`,
		lifespan: persistAfterPart ? PieceLifespan.OutOnRundownEnd : PieceLifespan.WithinPart,
		sourceLayerId: SourceLayer.BgMusicFx,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.BgMusicFx),
		content: {
			fileName: label === 'Wipe' ? 'EMPTY' : BG_MUSIC_A_FILE,
			ignoreAudioFormat: true,
			timelineObjects: casparOwnsMusicBeds(config)
				? label === 'Wipe'
					? createCasparWipeBedTimelineObjects(
							activeBed,
							timelineEnable,
							restoreAtMs,
							duckDuringWipe,
							restartAfterWipe
						)
					: createDualChannelAudioBedTimelineObjects(BG_MUSIC_A_FILE, {
							volume: 0,
							priority: 2,
							...(timelineEnable ? { enable: timelineEnable } : {}),
						})
				: [
						...(['A', 'C'] as const)
							.filter(() => hasVmixBeds(config))
							.flatMap((bed) => [
								// Intro/Outro: undefined enable = open-ended mute on both beds.
								// Wipe: with ducking enabled the ACTIVE bed is muted for the SFX
								// window; with ducking disabled no object pins it. The INACTIVE bed
								// is hard-muted open-ended so a leaked bed can never double up.
								// Wipe without a positive mute window: emit nothing.
								...(label !== 'Wipe' ||
								(vmixMuteEnable !== undefined && (bed !== activeBed || duckDuringWipe))
									? [
											vmixBedAudioObject(
												bed,
												label === 'Wipe'
													? bed === activeBed
														? (vmixMuteEnable as TimelineBlueprintExt['enable'])
														: { start: 0 }
													: (vmixMuteEnable ?? { start: 0 }),
												2,
												{
													muted: true,
													volume: getVmixBedVolume(config),
												}
											),
										]
									: []),
								// Restart the bed input from 0 at unmute — the AUDIO toggle
								// leaves the input's position running. `restart` carries a
								// per-part string: RESTART_INPUT only fires on a truthy value
								// change, while seek:0 would emit nothing on a second
								// identical wipe (SET_POSITION diffs by value).
								// Only the ACTIVE bed restarts: Restart/PLAY on a muted input
								// can re-route its audio out-of-band (vMix AudioAuto) while
								// TSR's cached state still says muted — the bed resurrects.
								...(restartAfterWipe && bed === activeBed
									? [
											literal<TimelineBlueprintExt<TSR.TimelineContentVMixInput>>({
												id: '',
												enable: { start: restoreAtMs },
												layer: VMIX_BED_LAYERS[bed].input,
												priority: 2,
												content: {
													deviceType: TSR.DeviceType.VMIX,
													type: TSR.TimelineContentTypeVMix.INPUT,
													playing: true,
													loop: true,
													restart: partExternalId,
												},
											}),
										]
									: []),
								// Only the active bed un-mutes into the hit→fade-down envelope;
								// the inactive bed's own muted object resumes underneath.
								...(restartAfterWipe && bed === activeBed
									? vmixBedRestartEnvelope(config, bed, restoreAtMs, 2)
									: []),
							]),
						...micRampObjects,
					],
		},
		expectedPackages: [],
		prerollDuration: prerollMs,
	})
}

/** Mute the baseline A-bed during Intro (overlay carries its own audio). */
export function createIntroBackgroundMusicMutePiece(
	config: StudioConfig,
	partExternalId: string,
	durationMs?: number
): IBlueprintPiece {
	return createBackgroundMusicMutePiece(config, partExternalId, 'Intro', durationMs)
}

/** Mute A/C beds and any kolíska while Outro.mov plays (overlay owns the soundtrack). */
export function createOutroBackgroundMusicMutePiece(
	config: StudioConfig,
	partExternalId: string,
	durationMs?: number
): IBlueprintPiece {
	return createBackgroundMusicMutePiece(config, partExternalId, 'Outro', durationMs)
}

/**
 * Duck kolíska beds for the wipe SFX window (`wipe_sport` / themed stings):
 * the active bed is muted when `duckBedsDuringWipe` is on and rewinds via
 * seek-0 + hit envelope at the wipe's end when `restartBedsAfterWipe` is on;
 * the inactive bed stays hard-muted.
 * `sfxDelayMs` is the delay before the sting's audio starts beyond the file's
 * own SFX offset — vMix stingers fire `VMIX_STINGER_PREVIEW_LEAD_MS` after
 * Take, so their SFX lands that much later.
 */
export function createWipeBackgroundMusicMutePiece(
	config: StudioConfig,
	partExternalId: string,
	wipeDurationMs: number,
	wipeFile?: string,
	activeBed: VmixBed = 'A',
	sfxDelayMs = 0
): IBlueprintPiece {
	return createBackgroundMusicMutePiece(
		config,
		partExternalId,
		'Wipe',
		wipeDurationMs,
		wipeFile,
		activeBed,
		sfxDelayMs
	)
}

/** Swap to C-bed from the first Take in Šport onward (same koliska hit → duck envelope). */
export function createSportBackgroundMusicPiece(
	context: ICommonContext,
	config: StudioConfig,
	segmentExternalId: string
): IBlueprintPiece {
	return createBackgroundMusicBedPiece(
		context,
		config,
		BG_MUSIC_C_FILE,
		'BG music C (Šport)',
		`${segmentExternalId}_bg_music_c`
	) as IBlueprintPiece
}

/**
 * The piece a `bg-music` RE piece emits: starts the declared bed (vMix input
 * restart + unmute, or the file on the Caspar bed layers) and hard-mutes the
 * other bed — the explicit "switch music from this part onward" marker.
 * Returns undefined on vMix when `fileName` maps to no bed input.
 */
export function createBackgroundMusicBedPiece(
	context: ICommonContext,
	config: StudioConfig,
	fileName: string,
	name: string,
	pieceExternalId: string
): IBlueprintPiece | undefined {
	const bed = bgMusicBedForFileName(fileName)
	const playFile = toCasparPlayPath(fileName)
	if (!casparOwnsMusicBeds(config) && !bed) return undefined
	const otherBed: VmixBed = bed === 'C' ? 'A' : 'C'
	return literal<IBlueprintPiece>({
		enable: { start: 0 },
		externalId: pieceExternalId,
		name,
		lifespan: PieceLifespan.OutOnRundownEnd,
		sourceLayerId: SourceLayer.AudioBed,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.AudioBed),
		content: {
			fileName: playFile,
			timelineObjects: casparOwnsMusicBeds(config)
				? createDualChannelAudioBedTimelineObjects(playFile, {
						volume: KOLISKA_HIT_VOLUME,
						priority: 1,
						keyframes: koliskaMixerKeyframes(),
					})
				: [
						...(hasVmixBeds(config) && bed
							? [
									// restart key is per-piece: RESTART_INPUT fires on value
									// change, so a second identical bed piece still rewinds.
									vmixBedPlayObject(bed, { start: 0 }, 1, pieceExternalId),
									...vmixBedRestartEnvelope(config, bed, 0, 1),
									vmixBedAudioObject(otherBed, { start: 0 }, 1, { muted: true }),
								]
							: []),
					],
		},
		expectedPackages: !casparOwnsMusicBeds(config)
			? []
			: [
					createMediaFileExpectedPackage(
						context,
						fileName,
						[CasparCGLayers.CasparCGAudioBed, CasparCGLayers.CasparCGAudioBedPgm],
						{
							includeSideEffects: true,
						}
					),
				],
		prerollDuration: config.casparcgLatency,
	})
}

/**
 * Duck an AudioBed piece (e.g. sport C) for the wipe SFX window.
 * Sport music is often appended after {@link createWipeBackgroundMusicMutePiece}; mixer
 * keyframes guarantee `bg_music_c` stays at 0 even if the mute piece loses a priority race.
 * Pass `prerollMs = 0` so unmute lands at wipe CLEAR (Take + wipeDuration), not delayed.
 */
export function duckAudioBedPieceDuringWipe(piece: IBlueprintPiece, wipeDurationMs: number, sfxStartMs: number): void {
	if (wipeDurationMs <= 0) return
	// Bed stays live through the wipe's silent head — duck only once the SFX
	// actually starts (per-file {@link getWipeSfxStartMs}), restore at sting end.
	const muteFrom = Math.max(0, Math.min(sfxStartMs, wipeDurationMs))
	const muteDuration = wipeDurationMs - muteFrom
	if (muteDuration <= 0) return
	const restoreAt = wipeDurationMs
	for (const obj of piece.content.timelineObjects ?? []) {
		const layer = String(obj.layer)
		if (
			layer !== (CasparCGLayers.CasparCGAudioBed as string) &&
			layer !== (CasparCGLayers.CasparCGAudioBedPgm as string)
		) {
			continue
		}
		const content = obj.content as TSR.TimelineContentCCGMedia | undefined
		if (!content || content.type !== TSR.TimelineContentTypeCasparCg.MEDIA) continue
		const baseVolume =
			typeof content.mixer?.volume === 'number' && Number.isFinite(content.mixer.volume)
				? content.mixer.volume
				: 1
		const existing = ((obj as TimelineBlueprintExt).keyframes ?? []) as NonNullable<
			TimelineBlueprintExt<TSR.TimelineContentCCGMedia>['keyframes']
		>
		const restoreVolume = mixerVolumeAtOrBefore(existing, baseVolume, restoreAt)
		// Bed envelopes (e.g. the kolíska hit at 0) keep running until the mute
		// actually starts — drop only keyframes inside the mute window.
		const preservedKeyframes = existing.filter((kf) => keyframeStartMs(kf) < muteFrom)
		const laterKeyframes = existing.filter((kf) => keyframeStartMs(kf) > restoreAt)
		;(obj as TimelineBlueprintExt).keyframes = [
			...preservedKeyframes,
			{
				id: '',
				enable: { start: muteFrom, duration: muteDuration },
				content: {
					deviceType: TSR.DeviceType.CASPARCG,
					type: TSR.TimelineContentTypeCasparCg.MEDIA,
					mixer: { volume: 0 },
				},
			},
			{
				id: '',
				enable: { start: restoreAt },
				content: {
					deviceType: TSR.DeviceType.CASPARCG,
					type: TSR.TimelineContentTypeCasparCg.MEDIA,
					mixer: { volume: restoreVolume },
				},
			},
			...laterKeyframes,
		]
	}
}

/** `enable.start` of a keyframe in ms (non-numeric/absent → +∞ so it sorts last). */
function keyframeStartMs(kf: { enable?: unknown }): number {
	const enable = kf.enable as { start?: number } | Array<unknown> | undefined
	if (!enable || Array.isArray(enable)) return Number.POSITIVE_INFINITY
	return typeof enable.start === 'number' && Number.isFinite(enable.start) ? enable.start : Number.POSITIVE_INFINITY
}

/** Latest mixer volume from keyframes at or before `timeMs`, else `baseVolume`. */
function mixerVolumeAtOrBefore(
	keyframes: NonNullable<TimelineBlueprintExt<TSR.TimelineContentCCGMedia>['keyframes']>,
	baseVolume: number,
	timeMs: number
): number {
	let volume = baseVolume
	for (const kf of keyframes) {
		const start = keyframeStartMs(kf)
		if (start > timeMs) continue
		const mixerVol = (kf.content as { mixer?: { volume?: number } } | undefined)?.mixer?.volume
		if (typeof mixerVol === 'number' && Number.isFinite(mixerVol)) {
			volume = mixerVol
		}
	}
	return volume
}

/** True for the "SPRÁVY JEDNOU VETOU" segment — its SYNs carry a live moderator read, so the mic stays up. */
export function isSjvSegmentName(name: string): boolean {
	const normalized = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
	return /^spravy jednou/u.test(normalized)
}

/** True when the segment name starts with "sport" (accent-insensitive) — the Šport bed-swap segment. */
export function isSportSegmentName(name: string): boolean {
	const normalized = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
	// Word-start match only — avoid false positives like "Transport".
	return /^sport(?:\b|$)/u.test(normalized)
}

/** True for the closing segment ("ZÁVER + AVIZO") — swaps the bed back C → A. */
export function isZaverSegmentName(name: string): boolean {
	const normalized = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
	return /^(?:zaver|avizo)(?:\b|$)/u.test(normalized)
}

/** True for the weather segment ("POČASIE") — predecessor check for the leave-weather teardown. */
export function isPocasieSegmentName(name: string): boolean {
	const normalized = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
	return /^pocasie(?:\b|$)/u.test(normalized)
}

/** True for every segment that owns bed C outright — Šport, Počasie, Záver/Avízo. */
export function isCBlockSegmentName(name: string): boolean {
	return isSportSegmentName(name) || isPocasieSegmentName(name) || isZaverSegmentName(name)
}

/**
 * Name of the segment immediately before this one (editorial rank order), or
 * undefined when there is none. Segment-name checks (Počasie/Záver) answer
 * cross-segment questions at a segment's first part — within a segment the
 * loop sees the previous part's objects directly.
 */
export function previousSegmentNameForGeneration(
	rundownId: string,
	segmentExternalId: string | undefined,
	segmentName: string,
	rank?: number
): string | undefined {
	const state = vmixBedGenerationByRundownId.get(rundownId)
	if (!state) return undefined
	const selfKey = segmentExternalId ?? segmentName
	const self = state.segments.get(selfKey)
	const selfRank = rank ?? self?.rank ?? Number.MAX_SAFE_INTEGER
	const selfOrder = self?.order ?? Number.MAX_SAFE_INTEGER
	let previous: { rank: number; order: number; name: string } | undefined
	for (const [key, rec] of state.segments) {
		if (key === selfKey) continue
		// Precedes in editorial order: lower rank wins; rank ties (test
		// fixtures rank everything 0) fall back to first-seen order.
		const precedes =
			rec.rank < selfRank ||
			(rec.rank === selfRank && selfRank !== Number.MAX_SAFE_INTEGER && rec.order < selfOrder)
		if (
			precedes &&
			(!previous || rec.rank > previous.rank || (rec.rank === previous.rank && rec.order > previous.order))
		) {
			previous = rec
		}
	}
	return previous?.name
}

/** Sisyfos ForceMute channel entries for every configured Playback source. */
export function getPlaybackForceMuteChannels(
	config: StudioConfig
): { type: AudioSourceType.Playback; index: number; isOn: false }[] {
	const playbackSources = Object.values<SiyfosSourceConfig>(config.sisyfosSources).filter(
		(source) => source.type === AudioSourceType.Playback
	)

	return playbackSources.map((_source, index) => ({
		type: AudioSourceType.Playback,
		index,
		isOn: false as const,
	}))
}

/** Host mics — muted under SYN and during wipe SFX (mic becomes an input). */
export function getHostForceMuteChannels(
	config: StudioConfig
): { type: AudioSourceType.Host; index: number; isOn: false }[] {
	const hostSources = Object.values<SiyfosSourceConfig>(config.sisyfosSources).filter(
		(source) => source.type === AudioSourceType.Host
	)

	return hostSources.map((_source, index) => ({
		type: AudioSourceType.Host,
		index,
		isOn: false as const,
	}))
}

/** Playback + Host — mute set while wipe SFX is audible (Guest stays untouched). */
export function getWipeForceMuteChannels(
	config: StudioConfig
): { type: AudioSourceType; index: number; isOn: false }[] {
	return [...getPlaybackForceMuteChannels(config), ...getHostForceMuteChannels(config)]
}
