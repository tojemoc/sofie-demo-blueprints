import { describe, expect, it } from 'vitest'

import { PieceLifespan, TSR } from '@sofie-automation/blueprints-integration'

import {
	BG_MUSIC_A_FILE,
	BG_MUSIC_C_FILE,
	bgMusicBedForFileName,
	bgMusicDeclarationForObjects,
	createBackgroundMusicBedPiece,
	createWipeBackgroundMusicMutePiece,
	declaredVmixBedForIngestSegment,
	duckAudioBedPieceDuringWipe,
	getVmixActiveBedForGeneration,
	isSportSegmentName,
	isZaverSegmentName,
	KOLISKA_BED_VOLUME,
	KOLISKA_HIT_DURATION_MS,
	KOLISKA_HIT_VOLUME,
	resetVmixBedGenerationForTests,
	setVmixActiveBedForGeneration,
	setVmixBedForPartGeneration,
} from '../base/showstyle/helpers/backgroundMusic.js'
import { StudioConfig, VisionMixerDevice } from '../base/studio/helpers/config.js'
import { CasparCGLayers, VMixLayers } from '../base/studio/layers.js'
import { SomeObject } from '../common/definitions/objects.js'
import { hybridCasparConfig } from './helpers/smokeRundownIngest.js'

const mockContext = {
	getHashId: (origin: string) => `hash_${origin}`,
	unhashId: (hash: string) => hash,
	logDebug: () => undefined,
	logInfo: () => undefined,
	logWarning: () => undefined,
	logError: () => undefined,
}

function createRequiredBedPiece(...args: Parameters<typeof createBackgroundMusicBedPiece>) {
	const piece = createBackgroundMusicBedPiece(...args)
	expect(piece).toBeDefined()
	if (!piece) throw new Error('expected bg-music bed piece')
	return piece
}

describe('isSportSegmentName', () => {
	it('matches Šport segment names', () => {
		expect(isSportSegmentName('Šport')).toBe(true)
		expect(isSportSegmentName('Sport NEXT')).toBe(true)
	})

	it('does not match unrelated names containing sport as a substring', () => {
		expect(isSportSegmentName('Transport')).toBe(false)
		expect(isSportSegmentName('Motorsport')).toBe(false)
	})
})

describe('koliska bed envelope', () => {
	it('starts loud then ducks after the hit window on LED and PGM', () => {
		const piece = createRequiredBedPiece(
			mockContext,
			hybridCasparConfig,
			BG_MUSIC_A_FILE,
			'BG music A',
			'part_bg_music_a'
		)
		expect(piece.lifespan).toBe(PieceLifespan.OutOnRundownEnd)
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		expect(timelines.map((tl) => tl.layer)).toEqual([
			CasparCGLayers.CasparCGAudioBed,
			CasparCGLayers.CasparCGAudioBedPgm,
		])

		for (const tl of timelines) {
			const content = tl.content as TSR.TimelineContentCCGMedia
			expect(content.mixer?.volume).toBe(KOLISKA_HIT_VOLUME)
			expect(tl.keyframes?.[0]?.enable).toEqual({ start: KOLISKA_HIT_DURATION_MS })
			expect((tl.keyframes?.[0]?.content as { mixer?: { volume?: number } }).mixer?.volume).toBe(
				KOLISKA_BED_VOLUME
			)
		}
	})

	it('does apply koliska keyframes to sport background music', () => {
		const piece = createRequiredBedPiece(
			mockContext,
			hybridCasparConfig,
			BG_MUSIC_C_FILE,
			'BG music C',
			'part_bg_music_c'
		)
		expect(piece.content, 'sport background music piece content missing').toBeDefined()
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const timeline of timelines) {
			expect((timeline as { keyframes?: unknown[] }).keyframes?.[0]).toMatchObject({
				enable: { start: KOLISKA_HIT_DURATION_MS },
			})
		}
	})

	it('uses a 2s koliska hit window', () => {
		expect(KOLISKA_HIT_DURATION_MS).toBe(2000)
	})

	it('mutes LED+PGM beds for the wipe SFX window, then EMPTY→bed diff restarts it from 0', () => {
		const piece = createWipeBackgroundMusicMutePiece(hybridCasparConfig, 'part-sport-1', 2500, 'wipes/wipe', 'A')
		expect(piece.name).toBe('BG music mute (Wipe)')
		const preroll = hybridCasparConfig.casparcgLatency
		// Piece duration includes preroll so Sofie does not truncate the Take-relative mute.
		expect(piece.enable).toEqual({ start: 0, duration: preroll + 2500 })
		expect(piece.lifespan).toBe(PieceLifespan.WithinPart)
		expect(piece.prerollDuration).toBe(preroll)
		// `wipe.mov` SFX starts ~400 ms in — the bed stays live under the silent head.
		const sfxOffsetMs = 400
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines.map((tl) => tl.layer)).toEqual([
			CasparCGLayers.CasparCGAudioBed,
			CasparCGLayers.CasparCGAudioBedPgm,
		])
		for (const tl of timelines) {
			// Take-relative: object start offsets piece preroll so mute covers the sting tail.
			expect(tl.enable).toEqual({ start: preroll + sfxOffsetMs, duration: 2500 - sfxOffsetMs })
			// EMPTY (not volume 0) — the media diff back to the bed file re-PLAYs it from 0.
			expect((tl.content as TSR.TimelineContentCCGMedia).file).toBe('EMPTY')
			expect(tl.priority).toBe(2)
		}
	})

	it('restart-off ducks Caspar beds with volume 0 on the same file so the loop continues', () => {
		const config: StudioConfig = {
			...hybridCasparConfig,
			vmixProgram: { ...hybridCasparConfig.vmixProgram, restartBedsAfterWipe: false },
		}
		const piece = createWipeBackgroundMusicMutePiece(config, 'part-sport-1', 2500, 'wipes/wipe', 'C')
		const preroll = hybridCasparConfig.casparcgLatency
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const tl of timelines) {
			const content = tl.content as TSR.TimelineContentCCGMedia
			expect(content.file).toBe(BG_MUSIC_C_FILE)
			expect(content.mixer?.volume).toBe(0)
			expect(tl.enable).toEqual({ start: preroll + 400, duration: 2500 - 400 })
		}
	})

	it('restart/duck/mute-off emits no Caspar wipe bed objects', () => {
		const config: StudioConfig = {
			...hybridCasparConfig,
			vmixProgram: {
				...hybridCasparConfig.vmixProgram,
				restartBedsAfterWipe: false,
				duckBedsDuringWipe: false,
				muteBedsDuringWipe: false,
			},
		}
		const piece = createWipeBackgroundMusicMutePiece(config, 'part-sport-1', 2500, 'wipes/wipe', 'C')
		expect(piece.content?.timelineObjects ?? []).toEqual([])
	})

	it('duck/mute-off still uses a brief EMPTY pulse when Caspar bed restart remains on', () => {
		const config: StudioConfig = {
			...hybridCasparConfig,
			vmixProgram: { ...hybridCasparConfig.vmixProgram, duckBedsDuringWipe: false, muteBedsDuringWipe: false },
		}
		const piece = createWipeBackgroundMusicMutePiece(config, 'part-sport-1', 2500, 'wipes/wipe', 'C')
		const preroll = hybridCasparConfig.casparcgLatency
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const tl of timelines) {
			expect((tl.content as TSR.TimelineContentCCGMedia).file).toBe('EMPTY')
			expect(tl.enable).toEqual({ start: preroll + 2500 - 40, duration: 40 })
		}
	})

	it('detects ZAVER+AVIZO segment names', () => {
		expect(isZaverSegmentName('ZÁVER + AVIZO')).toBe(true)
		expect(isZaverSegmentName('Zaver')).toBe(true)
		expect(isZaverSegmentName('POČASIE')).toBe(false)
		expect(isZaverSegmentName('Headlines')).toBe(false)
	})

	it('ducks sport C during wipe then restores the koliska bed volume at wipe CLEAR', () => {
		const piece = createRequiredBedPiece(
			mockContext,
			hybridCasparConfig,
			BG_MUSIC_C_FILE,
			'BG music C',
			'part_bg_music_c'
		)
		const wipeMs = 2500
		duckAudioBedPieceDuringWipe(piece, wipeMs, 0)
		for (const tl of piece.content?.timelineObjects ?? []) {
			const keyframes =
				(tl as { keyframes?: Array<{ enable?: { start?: number }; content?: unknown }> }).keyframes ?? []
			const muteKf = keyframes.find((kf) => kf.enable?.start === 0)
			const restoreKf = keyframes.find((kf) => kf.enable?.start === wipeMs)
			expect((muteKf?.content as { mixer?: { volume?: number } })?.mixer?.volume).toBe(0)
			// Koliska duck at 2s is before wipe end — restore must not jump back to hit volume.
			expect((restoreKf?.content as { mixer?: { volume?: number } })?.mixer?.volume).toBe(KOLISKA_BED_VOLUME)
			expect(keyframes.some((kf) => kf.enable?.start === KOLISKA_HIT_DURATION_MS)).toBe(false)
		}
	})
})

describe('bg-music piece declarations', () => {
	const vmixStudioConfig: StudioConfig = {
		...hybridCasparConfig,
		visionMixer: { type: VisionMixerDevice.VMix, host: '127.0.0.1', port: 8088, deviceId: 'vmix0' },
		casparcg: {
			...hybridCasparConfig.casparcg,
			hypercomposed: { ledChannel: 1, pgmChannel: 4, bgChannelA: 2, bgChannelB: 3 },
		},
		vmixSources: {},
		vmixProgram: {
			cameraInput: 1,
			lookAInput: 2,
			lookBInput: 3,
			cleanGfxInput: 4,
			bedAInput: 6,
			bedCInput: 7,
		},
	}

	it('maps bg-music file names to vMix beds', () => {
		expect(bgMusicBedForFileName('loops/bg_music_a.wav')).toBe('A')
		expect(bgMusicBedForFileName('loops/bg_music_c.wav')).toBe('C')
		expect(bgMusicBedForFileName('loops/bg_music_c')).toBe('C')
		expect(bgMusicBedForFileName('loops/other_song.wav')).toBeUndefined()
	})

	it('reads the declaration from a part bg-music object (last wins)', () => {
		const objects = [
			{ objectType: 'bg-music', attributes: { fileName: 'loops/bg_music_a.wav' } },
			{ objectType: 'camera', attributes: {} },
			{ objectType: 'bg-music', attributes: { fileName: 'loops/bg_music_c.wav' } },
		] as unknown as SomeObject[]
		expect(bgMusicDeclarationForObjects(objects)).toEqual({ fileName: 'loops/bg_music_c.wav', bed: 'C' })
		expect(bgMusicDeclarationForObjects([])).toBeUndefined()
	})

	it('trims raw ingest names, falls back to clipName, and ignores blank declarations', () => {
		const segmentWithPieces = (pieces: Array<Record<string, unknown>>) => ({ parts: [{ payload: { pieces } }] })
		expect(
			declaredVmixBedForIngestSegment(
				segmentWithPieces([
					{ objectType: 'bg-music', attributes: { fileName: '  ' }, clipName: ' loops/bg_music_c.wav ' },
				])
			)
		).toBe('C')
		expect(
			declaredVmixBedForIngestSegment(
				segmentWithPieces([
					{ objectType: 'bg-music', attributes: { fileName: 'loops/bg_music_c.wav' } },
					{ objectType: 'bg-music', attributes: { fileName: '  ' }, clipName: '  ' },
				])
			)
		).toBe('C')
	})

	it('emits a vMix switch piece: declared bed restarts, other bed is muted', () => {
		const piece = createRequiredBedPiece(
			mockContext,
			vmixStudioConfig,
			'loops/bg_music_c.wav',
			'BG music C',
			'part-x_bg_music'
		)
		const layers = (piece?.content.timelineObjects ?? []).map((tl) => String(tl.layer))
		expect(layers).toContain(VMixLayers.VMixBedC)
		expect(layers).toContain(VMixLayers.VMixBedCAudio)
		expect(layers).toContain(VMixLayers.VMixBedAAudio)
		expect(piece?.lifespan).toBe(PieceLifespan.OutOnRundownEnd)
		const muteA = piece?.content.timelineObjects.find(
			(tl) => String(tl.layer) === (VMixLayers.VMixBedAAudio as string)
		)
		expect((muteA?.content as { muted?: boolean }).muted).toBe(true)
		const bedInputs = (piece?.content.timelineObjects ?? []).filter(
			(tl) => String(tl.layer) === (VMixLayers.VMixBedC as string)
		)
		expect(bedInputs).toHaveLength(2)
		const transient = bedInputs.find((tl) => tl.priority === 2)
		expect(transient?.enable).toMatchObject({ start: 0, duration: 100 })
		expect((transient?.content as { restart?: string }).restart).toBe('part-x_bg_music')
		const persistent = bedInputs.find((tl) => tl.priority === 1)
		expect(persistent?.enable).toEqual({ start: 0 })
		expect((persistent?.content as { restart?: string }).restart).toBeUndefined()
		// A file that maps to no bed input cannot switch vMix inputs — no piece.
		expect(
			createBackgroundMusicBedPiece(mockContext, vmixStudioConfig, 'loops/other.wav', 'x', 'x_bg_music')
		).toBeUndefined()
	})

	it('emits the bed file on the Caspar audio layers for Caspar-owned beds', () => {
		const piece = createRequiredBedPiece(
			mockContext,
			hybridCasparConfig,
			'loops/bg_music_a.wav',
			'BG music A',
			'part-y_bg_music'
		)
		const timelines = piece?.content.timelineObjects ?? []
		expect(timelines.map((tl) => tl.layer)).toEqual([
			CasparCGLayers.CasparCGAudioBed,
			CasparCGLayers.CasparCGAudioBedPgm,
		])
		for (const tl of timelines) {
			expect((tl.content as TSR.TimelineContentCCGMedia).file).toBe('loops/bg_music_a')
		}
		expect(piece?.expectedPackages).toHaveLength(1)
	})

	it('declared beds persist by editorial rank and later declarations can switch back', () => {
		resetVmixBedGenerationForTests()
		setVmixActiveBedForGeneration('rd-decl', 'seg-headlines', 'HEADLINES', 0)
		expect(getVmixActiveBedForGeneration('rd-decl')).toBeUndefined()
		setVmixActiveBedForGeneration('rd-decl', 'seg-sport', 'ŠPORT', 1, 'C')
		// The declaration belongs to a part inside Šport, so the segment starts
		// undeclared; part generation performs the switch.
		expect(getVmixActiveBedForGeneration('rd-decl')).toBeUndefined()
		setVmixBedForPartGeneration('rd-decl', 'C')
		expect(getVmixActiveBedForGeneration('rd-decl')).toBe('C')
		setVmixActiveBedForGeneration('rd-decl', 'seg-late', 'ZÁVER + AVIZO', 2, 'A')
		// ZÁVER starts with the inherited C even though its own later part declares A.
		expect(getVmixActiveBedForGeneration('rd-decl')).toBe('C')
		setVmixActiveBedForGeneration('rd-decl', 'seg-after', 'Extra story', 3)
		expect(getVmixActiveBedForGeneration('rd-decl')).toBe('A')
		resetVmixBedGenerationForTests()
	})

	it('a Šport or weather segment name alone never activates bed C', () => {
		resetVmixBedGenerationForTests()
		setVmixActiveBedForGeneration('rd-no-fallback', 'seg-story', 'STORY', 0)
		expect(getVmixActiveBedForGeneration('rd-no-fallback')).toBeUndefined()
		setVmixActiveBedForGeneration('rd-no-fallback', 'seg-sport', 'ŠPORT', 1)
		expect(getVmixActiveBedForGeneration('rd-no-fallback')).toBeUndefined()
		setVmixActiveBedForGeneration('rd-no-fallback', 'seg-weather', 'POČASIE', 2)
		expect(getVmixActiveBedForGeneration('rd-no-fallback')).toBeUndefined()
		resetVmixBedGenerationForTests()
	})
})
