import { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { fromArrayBuffer } from 'geotiff';
import { ColorMap, ColorMapDomainStrategy } from '@urban-toolkit/autk-core';

import { GeotiffTable, RasterBandMetadata } from '../../interfaces';
import { LoadGeoTiffParams } from './interfaces';
import { DEFAULT_WORKSPACE_NAME, DEFAULT_SOURCE_CRS, DEFAULT_WORKSPACE_CRS } from '../../consts';
import { getColumnsFromDuckDbTableDescribe, qualifySqlTable, quoteSqlLiteral, sqlNumber } from '../../utils';
import { RasterStore } from '../../raster-store';

const DEFAULT_MAX_RASTER_CELLS = 1_000_000;

/**
 * Loads a GeoTIFF raster file into DuckDB as a compact metadata table.
 */
export class LoadGeoTiffUseCase {
  private conn: AsyncDuckDBConnection;
  private rasterStore: RasterStore;

  constructor(_db: AsyncDuckDB, conn: AsyncDuckDBConnection, rasterStore: RasterStore = new RasterStore()) {
    void _db;
    this.conn = conn;
    this.rasterStore = rasterStore;
  }

  async exec(params: LoadGeoTiffParams & { workspaceCrs?: string }): Promise<GeotiffTable> {
    const {
      geotiffFileUrl,
      geotiffArrayBuffer,
      outputTableName,
      sourceCrs = DEFAULT_SOURCE_CRS,
      workspace = DEFAULT_WORKSPACE_NAME,
      workspaceCrs = DEFAULT_WORKSPACE_CRS,
      maxRasterCells,
      resampleMethod = 'bilinear',
      categoricalRgb,
    } = params;

    const sourceColors = new Map<number, number>();
    let categories: string[] | undefined;
    if (categoricalRgb) {
      const { type, colors, domainSpec, interpolator } = categoricalRgb;
      if (type !== 'categorical' || interpolator !== undefined || domainSpec?.type !== ColorMapDomainStrategy.USER) {
        throw new Error('Categorical RGB import requires a custom categorical palette and a USER domain.');
      }
      ColorMap.validatePalette(categoricalRgb);
      categories = [...domainSpec.params];
      if (categories.length !== colors.length || categories.some(name => typeof name !== 'string' || !name.trim())
        || new Set(categories).size !== categories.length) {
        throw new Error('Categorical RGB import requires one source color per unique, nonempty category name.');
      }
      colors.forEach((hex, index) => {
        const digits = hex.length === 4 ? [...hex.slice(1)].map(digit => digit.repeat(2)).join('') : hex.slice(1);
        const key = Number.parseInt(digits, 16);
        if (sourceColors.has(key)) throw new Error('Categorical RGB import requires distinct source colors.');
        sourceColors.set(key, index);
      });
    }

    if (!geotiffFileUrl && !geotiffArrayBuffer) {
      throw new Error('Either geotiffFileUrl or geotiffArrayBuffer must be provided.');
    }
    if (geotiffFileUrl && geotiffArrayBuffer) {
      throw new Error('Cannot provide both geotiffFileUrl and geotiffArrayBuffer.');
    }

    const targetCrs = workspaceCrs;
    const qualifiedTableName = qualifySqlTable(workspace, outputTableName);
    const cellLimit = Math.max(1, Math.floor(sqlNumber(maxRasterCells ?? DEFAULT_MAX_RASTER_CELLS)));

    let buffer: ArrayBuffer;
    if (geotiffFileUrl) {
      const response = await fetch(geotiffFileUrl);
      if (!response.ok) {
        throw new Error(`Failed to fetch GeoTIFF from ${geotiffFileUrl}: HTTP ${response.status}`);
      }
      buffer = await response.arrayBuffer();
    } else {
      buffer = geotiffArrayBuffer!;
    }

    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage(0);

    const origin = image.getOrigin();
    const matrix = image.getFileDirectory().getValue('ModelTransformation');
    if (matrix && (matrix[1] !== 0 || matrix[4] !== 0)) {
      throw new Error('Rotated or sheared GeoTIFF grids are not supported by compact rasters.');
    }
    const resolution = matrix ? [matrix[0], matrix[5]] : image.getResolution();
    const bbox = image.getBoundingBox();
    const originX = Number(origin[0]);
    const originY = Number(origin[1]);
    const sourceMinX = Math.min(Number(bbox[0]), Number(bbox[2]));
    const sourceMinY = Math.min(Number(bbox[1]), Number(bbox[3]));
    const sourceMaxX = Math.max(Number(bbox[0]), Number(bbox[2]));
    const sourceMaxY = Math.max(Number(bbox[1]), Number(bbox[3]));
    const fullWidth = Number(image.getWidth());
    const fullHeight = Number(image.getHeight());
    const bandCount = Number(image.getSamplesPerPixel());
    if (categories && (bandCount !== 3 || image.getFileDirectory().getValue('PhotometricInterpretation') !== 2)) {
      throw new Error('Categorical RGB import requires a three-band RGB GeoTIFF.');
    }
    [originX, originY, sourceMinX, sourceMinY, sourceMaxX, sourceMaxY, fullWidth, fullHeight, bandCount].forEach(sqlNumber);
    const fullPixelCount = fullWidth * fullHeight;

    const scale = fullPixelCount > cellLimit ? Math.sqrt(cellLimit / fullPixelCount) : 1;
    const width = Math.max(1, Math.min(fullWidth, Math.floor(fullWidth * scale)));
    const height = Math.max(1, Math.min(fullHeight, Math.floor(fullHeight * scale)));
    if (scale < 1) {
      console.warn(
        `GeoTIFF '${outputTableName}' has ${fullWidth}x${fullHeight} pixels, above the ${cellLimit}-cell limit, `
        + `so it was resampled to ${width}x${height}. Pass maxRasterCells to keep more detail.`,
      );
    }
    const actualResX = (sourceMaxX - sourceMinX) / width;
    const actualResY = (sourceMaxY - sourceMinY) / height;
    [width, height, actualResX, actualResY].forEach(sqlNumber);

    const rasters = await image.readRasters({ width, height, resampleMethod: categories ? 'nearest' : resampleMethod, interleave: false });
    const sourceBands = rasters as unknown as Array<ArrayLike<number>>;
    const bands: RasterBandMetadata[] = [];
    const bandValues: Record<string, Float32Array> = {};
    const nodata = this.getNoDataValue(image);
    let unmatched = 0;
    let matched = 0;
    for (let b = 0; b < (categories ? 1 : bandCount); b++) {
      const id = `band_${b + 1}`;
      bands.push({ id, label: id, ...(categories ? { categories } : {}) });
      const source = sourceBands[b];
      const values = new Float32Array(source.length);
      for (let row = 0; row < height; row++) {
        const sourceRowOffset = row * width;
        const targetRowOffset = (resolution[1] < 0 ? height - 1 - row : row) * width;
        for (let col = 0; col < width; col++) {
          const offset = sourceRowOffset + col;
          const value = Number(source[offset]);
          const targetCol = resolution[0] < 0 ? width - 1 - col : col;
          let decoded = Number.NaN;
          if (categories) {
            const g = sourceBands[1][offset], b = sourceBands[2][offset];
            // A shared TIFF NoData value masks a whole pixel, not an individual color channel.
            if (!(nodata !== null && value === nodata && g === nodata && b === nodata)) {
              const isByte = (channel: number) => Number.isInteger(channel) && channel >= 0 && channel <= 255;
              const code = isByte(value) && isByte(g) && isByte(b) ? sourceColors.get(value * 65536 + g * 256 + b) : undefined;
              if (code === undefined) unmatched++;
              else { decoded = code; matched++; }
            }
          } else if (Number.isFinite(value) && (nodata === null || value !== nodata)) {
            decoded = value;
          }
          values[targetRowOffset + targetCol] = decoded;
        }
      }
      bandValues[id] = values;
    }
    if (categories && matched === 0) throw new Error(`No pixels matched the categorical RGB palette for '${outputTableName}'.`);
    if (unmatched > 0) console.warn(`GeoTIFF '${outputTableName}' has ${unmatched} unmatched RGB pixel(s); stored as NoData.`);

    const transformedBounds = await this.resolveBounds(
      sourceMinX,
      sourceMinY,
      sourceMaxX,
      sourceMaxY,
      sourceCrs,
      targetCrs,
    );

    this.assertFiniteBounds(transformedBounds, sourceCrs, targetCrs);

    await this.conn.query(`
      CREATE OR REPLACE TABLE ${qualifiedTableName} AS
      SELECT
        ${width}::INTEGER AS width,
        ${height}::INTEGER AS height,
        ${fullWidth}::INTEGER AS original_width,
        ${fullHeight}::INTEGER AS original_height,
        ${transformedBounds.minX}::DOUBLE AS min_x,
        ${transformedBounds.minY}::DOUBLE AS min_y,
        ${transformedBounds.maxX}::DOUBLE AS max_x,
        ${transformedBounds.maxY}::DOUBLE AS max_y,
        ${originX}::DOUBLE AS origin_x,
        ${originY}::DOUBLE AS origin_y,
        ${actualResX}::DOUBLE AS res_x,
        ${actualResY}::DOUBLE AS res_y,
        ${quoteSqlLiteral(sourceCrs)}::VARCHAR AS source_crs,
        ${quoteSqlLiteral(targetCrs)}::VARCHAR AS target_crs;
    `);

    const describeResult = await this.conn.query(`DESCRIBE ${qualifiedTableName};`);
    const columns = getColumnsFromDuckDbTableDescribe(describeResult.toArray());

    this.rasterStore.set(workspace, outputTableName, {
      width,
      height,
      originalWidth: fullWidth,
      originalHeight: fullHeight,
      minX: transformedBounds.minX,
      minY: transformedBounds.minY,
      maxX: transformedBounds.maxX,
      maxY: transformedBounds.maxY,
      originX,
      originY,
      sourceMinX,
      sourceMinY,
      resX: actualResX,
      resY: actualResY,
      sourceCrs,
      targetCrs,
      bands,
      values: bandValues,
    });

    return {
      source: 'geotiff',
      type: 'raster',
      name: outputTableName,
      columns,
      bands,
    };
  }

  private getNoDataValue(image: any): number | null {
    const raw = typeof image.getGDALNoData === 'function' ? image.getGDALNoData() : null;
    if (raw === null || raw === undefined) return null;
    const nodata = Number(raw);
    return Number.isFinite(nodata) ? nodata : null;
  }

  private async resolveBounds(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    sourceCrs: string,
    targetCrs: string,
  ): Promise<{ minX: number; minY: number; maxX: number; maxY: number }> {
    if (sourceCrs === targetCrs) {
      return { minX, minY, maxX, maxY };
    }

    const result = await this.conn.query(`
      WITH corners AS (
        SELECT ST_Transform(ST_Point(x, y), ${quoteSqlLiteral(sourceCrs)}, ${quoteSqlLiteral(targetCrs)}, always_xy := true) AS geom
        FROM (VALUES
          (${minX}, ${minY}),
          (${minX}, ${maxY}),
          (${maxX}, ${minY}),
          (${maxX}, ${maxY})
        ) AS pts(x, y)
      )
      SELECT
        MIN(ST_X(geom)) AS min_x,
        MIN(ST_Y(geom)) AS min_y,
        MAX(ST_X(geom)) AS max_x,
        MAX(ST_Y(geom)) AS max_y
      FROM corners;
    `);

    const row = result.toArray()[0] as Record<string, unknown> | undefined;
    if (!row) {
      return { minX, minY, maxX, maxY };
    }

    return {
      minX: Number(row.min_x),
      minY: Number(row.min_y),
      maxX: Number(row.max_x),
      maxY: Number(row.max_y),
    };
  }

  private assertFiniteBounds(
    bounds: { minX: number; minY: number; maxX: number; maxY: number },
    sourceCrs: string,
    targetCrs: string,
  ): void {
    const values = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY];
    if (values.every((value) => Number.isFinite(value))) {
      return;
    }

    throw new Error(
      `Failed to transform GeoTIFF bounds from ${sourceCrs} to ${targetCrs}. ` +
      `The loader assumes EPSG:4326 (lat/lng) when sourceCrs is not provided. ` +
      `If the raster is not in EPSG:4326, pass the correct sourceCrs explicitly.`
    );
  }
}
