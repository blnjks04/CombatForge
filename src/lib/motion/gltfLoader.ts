/**
 * The one place a GLTFLoader is configured, for the viewport AND for headless (Node) reading, so both build the same
 * scene graph (node names, bones, clips) from the same bytes.
 *
 * Headless mode (`headless: true`) makes three's GLTFLoader work without a browser:
 * - textures are never decoded: the parser's texture / image hooks resolve to `null` (GLTFLoader's own
 *   "texture failed" path), so `createImageBitmap`, `URL.createObjectURL`, `self` and `document` are never touched;
 * - Draco-compressed primitives get an EMPTY geometry instead of failing the whole file (`dracoSkipped` reports it);
 *   skeleton and animations do not depend on mesh data.
 * Both modes decode EXT_meshopt_compression (three's WASM decoder works in Node and the browser), which compresses
 * animation data too in some exporters.
 */
import { BufferAttribute, BufferGeometry, type LoadingManager } from 'three';
import { type GLTF, GLTFLoader, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface GltfLoadOptions {
  /** Skip textures and Draco meshes so the loader runs in Node (no DOM). Default false (browser). */
  headless?: boolean;
  manager?: LoadingManager;
}

export interface ParsedGltf {
  gltf: GLTF;
  /** Headless only: number of Draco-compressed primitives replaced by an empty geometry. */
  dracoSkipped: number;
  /** Headless only: number of textures that were not decoded (always all of them). */
  texturesSkipped: number;
}

/** Minimal stand-in for DRACOLoader: every Draco primitive decodes to an empty (0-vertex) geometry. */
class EmptyDracoLoader {
  count = 0;
  preload() {
    return this;
  }
  decodeDracoFile(_buffer: ArrayBuffer, callback: (g: BufferGeometry) => void) {
    this.count++;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
    callback(g);
  }
  dispose() {}
}

/** GLTFLoader set up for this app. Headless = no texture decoding, Draco meshes become empty geometry. */
export function createGltfLoader(opts: GltfLoadOptions = {}): { loader: GLTFLoader; stats: () => { dracoSkipped: number; texturesSkipped: number } } {
  const loader = new GLTFLoader(opts.manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  let texturesSkipped = 0;
  const draco = opts.headless ? new EmptyDracoLoader() : null;
  if (opts.headless) {
    // GLTFLoader only needs `decodeDracoFile` / `preload` from its Draco loader.
    loader.setDRACOLoader(draco as unknown as Parameters<GLTFLoader['setDRACOLoader']>[0]);
    loader.register((parser: GLTFParser) => {
      // Built-in texture plugins (webp / avif / basisu) call parser.loadTextureImage; the parser itself calls
      // loadTexture. Both resolve to null = "no texture", which GLTFLoader already handles for broken images.
      const p = parser as unknown as { loadTexture: (i: number) => Promise<null>; loadTextureImage: (...a: unknown[]) => Promise<null> };
      p.loadTexture = () => {
        texturesSkipped++;
        return Promise.resolve(null);
      };
      p.loadTextureImage = () => {
        texturesSkipped++;
        return Promise.resolve(null);
      };
      return { name: 'combatforge_headless_textures' };
    });
  }
  return { loader, stats: () => ({ dracoSkipped: draco?.count ?? 0, texturesSkipped }) };
}

/** Parses a .glb / self-contained .gltf held in memory. Rejects with the loader's error. */
export function parseGltfBuffer(buffer: ArrayBuffer, opts: GltfLoadOptions = {}): Promise<ParsedGltf> {
  const { loader, stats } = createGltfLoader(opts);
  return new Promise((resolve, reject) => {
    try {
      loader.parse(buffer, '', (gltf) => resolve({ gltf, ...stats() }), (err) => reject(err));
    } catch (err) {
      reject(err);
    }
  });
}
