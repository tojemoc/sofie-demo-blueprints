import { IBlueprintPiece, ICommonContext, PieceLifespan, TSR } from '@sofie-automation/blueprints-integration'

import { literal } from '../../../common/util.js'
import { TimelineBlueprintExt } from '../../studio/customTypes.js'
import { StudioConfig } from '../../studio/helpers/config.js'
import { CasparCGLayers } from '../../studio/layers.js'
import { getOutputLayerForSourceLayer, SourceLayer } from '../applyconfig/layers.js'
import { createMediaFileExpectedPackage } from './mediaPackages.js'

/** Pre-rendered loop whose left half is black and right half carries the original left half of bg_loop. */
export const UNDER_DB_LOOP_FILE = 'loops/under_db_loop'

/** Pre-rendered closing-section LED loop. */
export const ZAVER_LOOP_FILE = 'loops/zaver_loop'

/**
 * Segments where LED `bg_loop` should be right-shifted (tema + section blocks).
 * Matches smoke ids (`seg-tema-*` / `seg-sjv` / `seg-sport`) and display-name tokens.
 * Display-name alternatives use Unicode letter boundaries so `sport` does not match
 * inside names like `Transport`. Weather onward (Počasie / tip / avízo / outro) keeps
 * the baseline fullscreen loop so the ZAVER frame is normal again.
 */
export function segmentUsesLedBgLoopZoom(segment: { name?: string; externalId?: string }): boolean {
	const externalId = segment.externalId ?? ''
	// Recognized weather-onward ids win over display-name tokens: a weather
	// segment named e.g. `Počasie: šport` must keep the fullscreen loop.
	if (/\bseg-(?:weather|pocasie|tip|avizo|zaver|outro|end)\b/i.test(externalId)) return false
	const haystack = `${externalId} ${segment.name ?? ''}`.trim()
	if (!haystack) return false
	// Ids: `seg-tema-1` etc. (`\b` after tema still holds before `-1`).
	if (/\bseg-(?:tema|sjv|sport)\b/i.test(haystack)) return true
	// Display names: complete tokens only (JS `\b` is ASCII-only; use \p{L}).
	return /(?<![\p{L}\p{N}])(?:tema|sjv|sport|šport)(?![\p{L}\p{N}])/iu.test(haystack)
}

/**
 * Play the pre-rendered doublebox LED loop on ClipPlayer1:
 * left half of the LED is black, the right half shows the LEFT half of bg_loop at
 * native scale (FILL x=0.5, scale 1 — right half hangs off-screen). WithinPart —
 * baseline fullscreen returns when the part ends (weather / tip / outro / avízo).
 */
export function createLedBgLoopZoomPiece(
	context: ICommonContext,
	config: StudioConfig,
	partExternalId: string
): IBlueprintPiece {
	return createLedLoopSwapPiece(
		context,
		config,
		partExternalId,
		UNDER_DB_LOOP_FILE,
		'LED under_db_loop (doublebox framing)',
		'led_bg_zoom'
	)
}

/** Closing-section loop swap, same Caspar layer/priority and wipe-cut retiming as the doublebox loop. */
export function createLedZaverLoopPiece(
	context: ICommonContext,
	config: StudioConfig,
	partExternalId: string
): IBlueprintPiece {
	return createLedLoopSwapPiece(context, config, partExternalId, ZAVER_LOOP_FILE, 'LED zaver_loop', 'led_zaver_loop')
}

function createLedLoopSwapPiece(
	context: ICommonContext,
	config: StudioConfig,
	partExternalId: string,
	fileName: string,
	name: string,
	externalIdSuffix: string
): IBlueprintPiece {
	return literal<IBlueprintPiece>({
		enable: {
			start: 0,
		},
		externalId: `${partExternalId}_${externalIdSuffix}`,
		name,
		lifespan: PieceLifespan.WithinPart,
		sourceLayerId: SourceLayer.LedBgLoopZoom,
		outputLayerId: getOutputLayerForSourceLayer(SourceLayer.LedBgLoopZoom),
		content: {
			fileName,
			timelineObjects: [
				literal<TimelineBlueprintExt<TSR.TimelineContentCCGMedia>>({
					id: '',
					enable: { start: 0 },
					layer: CasparCGLayers.CasparCGClipPlayer1,
					priority: 1,
					content: {
						deviceType: TSR.DeviceType.CASPARCG,
						type: TSR.TimelineContentTypeCasparCg.MEDIA,
						file: fileName,
						loop: true,
					},
				}),
			],
		},
		expectedPackages: [
			createMediaFileExpectedPackage(context, fileName, [CasparCGLayers.CasparCGClipPlayer1], {
				includeSideEffects: true,
			}),
		],
		prerollDuration: config.casparcgLatency,
	})
}
