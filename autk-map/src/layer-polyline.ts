import type { Camera } from '@urban-toolkit/autk-core';
import { VectorLayer } from './layer-vector';
import { PipelinePolyline } from './pipeline-polyline';
import type { LayerData } from './types-layers';
import type { Renderer } from './renderer';

/** Centerline layer whose visual width is resolved only by the render/picking shaders. */
export class PolylineLayer extends VectorLayer {
    declare protected _pipeline: PipelinePolyline;
    declare protected _pipelinePicking: PipelinePolyline;
    // Initialized by the parent's polymorphic loadLayerData call; do not emit a field initializer.
    declare private _polylineAttributes: Float32Array;

    get polylineAttributes(): Float32Array { return this._polylineAttributes; }

    /** Number of vec4 records per five-vertex node, including optional road trims. */
    get nodeStride(): number { return this._polylineAttributes.length / 4 / (this.position.length / 10); }

    override loadLayerData(data: LayerData): void {
        const vertexCount = data.geometry.reduce((count, geometry) => count + geometry.position.length / 2, 0);
        if (!data.polylineAttributes || vertexCount % 5 !== 0 || ![4, 8].includes(data.polylineAttributes.length / (vertexCount / 5))) {
            throw new Error('PolylineLayer requires width-independent adjacency attributes for every centerline node.');
        }
        this._polylineAttributes = data.polylineAttributes;
        super.loadLayerData(data);
    }

    override createPipeline(renderer: Renderer): void {
        this._pipeline = new PipelinePolyline(renderer);
        this._pipeline.build(this);
        this._pipelinePicking = new PipelinePolyline(renderer, true, this._pipeline);
        this._pipelinePicking.build(this);
    }

    override renderPickingPass(camera: Camera, passEncoder?: GPURenderPassEncoder): void {
        // Picking must use the new width even if it executes before the visible pass.
        this._pipelinePicking.updateWidth(this);
        super.renderPickingPass(camera, passEncoder);
    }
}
