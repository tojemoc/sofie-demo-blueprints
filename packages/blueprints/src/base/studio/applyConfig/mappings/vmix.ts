import { BlueprintMapping, BlueprintMappings, LookaheadMode, TSR } from '@sofie-automation/blueprints-integration'

import { VmixInputConfig } from '../../../../$schemas/generated/main-studio-config.js'
import { literal } from '../../../../common/util.js'
import { SourceType, StudioConfig } from '../../helpers/config.js'
import { VMixLayers } from '../../layers.js'

/** vMix INPUT/AUDIO/OVERLAY/PROGRAM/PREVIEW/RECORDING mappings for the studio's configured inputs. */
export function getVMixMappings(
	vmixSources: StudioConfig['vmixSources'],
	vmixProgram: StudioConfig['vmixProgram'],
	deviceId = 'vmix0'
): BlueprintMappings {
	const mappings: BlueprintMappings = {
		[VMixLayers.VMixMeProgram]: literal<BlueprintMapping<TSR.MappingVmixProgram>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,

			options: { mappingType: TSR.MappingVmixType.Program, index: 1 },
		}),
		[VMixLayers.VMixMePreview]: literal<BlueprintMapping<TSR.MappingVmixPreview>>({
			device: TSR.DeviceType.VMIX,
			deviceId,

			lookahead: LookaheadMode.WHEN_CLEAR,
			lookaheadMaxSearchDistance: 1,
			lookaheadDepth: 1,

			options: { mappingType: TSR.MappingVmixType.Preview, index: 1 },
		}),
		[VMixLayers.VMixOverlayGraphics]: literal<BlueprintMapping<TSR.MappingVmixOverlay>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,

			options: { mappingType: TSR.MappingVmixType.Overlay, index: 1 },
		}),
		// Recording state — a `RECORDING { on: true }` object enters the timeline on
		// the first on-air Take (inserted by onTake) and leaves at rundown end.
		[VMixLayers.VMixRecording]: literal<BlueprintMapping<TSR.MappingVmixRecording>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,

			options: { mappingType: TSR.MappingVmixType.Recording },
		}),
	}

	for (const [inputLayer, audioLayer, input] of [
		[VMixLayers.VMixLookInputA, VMixLayers.VMixLookInputAAudio, vmixProgram.lookAInput],
		[VMixLayers.VMixLookInputB, VMixLayers.VMixLookInputBAudio, vmixProgram.lookBInput],
	] as const) {
		mappings[inputLayer] = literal<BlueprintMapping<TSR.MappingVmixInput>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,
			options: { mappingType: TSR.MappingVmixType.Input, index: '' + input },
		})
		// disableDefaults: without it every resolved state carries the default
		// {muted:true} audio state for this input — an empty layer would keep
		// the look input muted while it is on air. The channel only owns the
		// input's audio while an AUDIO object lives on the layer.
		mappings[audioLayer] = literal<BlueprintMapping<TSR.MappingVmixAudioChannel>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,
			options: { mappingType: TSR.MappingVmixType.AudioChannel, index: '' + input, disableDefaults: true },
		})
	}

	for (const [inputLayer, audioLayer, input] of [
		[VMixLayers.VMixBedA, VMixLayers.VMixBedAAudio, vmixProgram.bedAInput],
		[VMixLayers.VMixBedC, VMixLayers.VMixBedCAudio, vmixProgram.bedCInput],
		[VMixLayers.VMixBedD, VMixLayers.VMixBedDAudio, vmixProgram.bedDInput],
	] as const) {
		if (typeof input !== 'number' || input <= 0) continue
		mappings[inputLayer] = literal<BlueprintMapping<TSR.MappingVmixInput>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,
			options: { mappingType: TSR.MappingVmixType.Input, index: '' + input },
		})
		mappings[audioLayer] = literal<BlueprintMapping<TSR.MappingVmixAudioChannel>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,
			options: { mappingType: TSR.MappingVmixType.AudioChannel, index: '' + input },
		})
	}

	// Moderator mic — ramps down under SYN / Intro / Outro. disableDefaults: an
	// empty layer must not carry the default {muted:true} and silence the mic.
	if (typeof vmixProgram.micInput === 'number' && vmixProgram.micInput > 0) {
		mappings[VMixLayers.VMixMicAudio] = literal<BlueprintMapping<TSR.MappingVmixAudioChannel>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.NONE,
			options: {
				mappingType: TSR.MappingVmixType.AudioChannel,
				index: '' + vmixProgram.micInput,
				disableDefaults: true,
			},
		})
	}

	const multiviewSource = Object.values<VmixInputConfig>(vmixSources).find(
		(source) => source.type === SourceType.MultiView
	)
	if (multiviewSource) {
		/**
		 * Note that the word "MultiView" here does not refer to a traditional multiviewer used to monitor inputs and outputs in a studio.
		 * Instead, vMix uses this word to describe an input which has other inputs overlaid on top of it like a DVE.
		 * This is vMix's version of an ATEM SuperSource.
		 */
		mappings[VMixLayers.VMixDVEMultiView] = literal<BlueprintMapping<TSR.MappingVmixInput>>({
			device: TSR.DeviceType.VMIX,
			deviceId,
			lookahead: LookaheadMode.WHEN_CLEAR,
			lookaheadMaxSearchDistance: 1,

			options: { mappingType: TSR.MappingVmixType.Input, index: '' + multiviewSource.input },
		})
	}

	return mappings
}
