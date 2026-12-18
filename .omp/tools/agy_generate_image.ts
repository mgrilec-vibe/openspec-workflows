import { promises as fs } from "node:fs";
import { extname, isAbsolute } from "node:path";

const FORMATS = ["jpeg", "png", "webp"] as const;
type Format = (typeof FORMATS)[number];
const EXTENSIONS: Record<string, Format> = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
};

type ImageRequest = {
  prompt: string;
  format?: Format;
  width?: number;
  height?: number;
  transparent?: boolean;
};

const OUTPUT_INSTRUCTION =
  "write the generated image to disk and output only one absolute image path, no prose/Markdown.";

type ExecResult = {
  code: number | null;
  killed: boolean;
  stdout: string;
  stderr: string;
};

type OptionalField = { optional(): unknown };

type CustomToolApi = {
  zod: {
    string(): {
      trim(): {
        min(length: number, message: string): unknown;
      };
    };
    enum(values: typeof FORMATS): OptionalField;
    number(): { int(): { min(value: number): OptionalField } };
    boolean(): OptionalField;
    object(shape: Record<keyof ImageRequest, unknown>): unknown;
  };
  exec(command: string, args: string[], options?: { signal?: AbortSignal }): Promise<ExecResult>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function generationPrompt({ prompt, width, height, transparent }: ImageRequest, format?: Format): string {
  if ((width === undefined) !== (height === undefined)) {
    throw new Error("Specify both width and height in pixels, or omit both.");
  }
  if (transparent && format === "jpeg") {
    throw new Error("JPEG cannot store transparency. Use PNG or WebP.");
  }

  const instructions = [prompt, ""];
  if (format) instructions.push(`Save the image as ${format.toUpperCase()} with a matching file extension.`);
  if (width !== undefined) instructions.push(`Use exactly ${width}x${height} pixels (width x height).`);
  if (transparent) {
    instructions.push("Use a transparent background with zero alpha outside the visible subject. Do not draw a checkerboard or a color key.");
  } else if (transparent === false) {
    instructions.push("Make every pixel fully opaque.");
  }
  instructions.push(OUTPUT_INSTRUCTION);
  return instructions.join("\n");
}

async function checkPixels(
  pi: CustomToolApi,
  path: string,
  { width, height, transparent }: ImageRequest,
  signal: AbortSignal,
) {
  if (width === undefined && transparent === undefined) return;

  // Read only the header for size checks. Inspect the alpha mask when opacity matters.
  const args = transparent === undefined
    ? ["identify", "-ping", "-format", "%w %h\n", path]
    : [path, "-alpha", "set", "-alpha", "extract", "-format", "%w %h %[fx:minima] %[fx:maxima]\n", "info:"];
  const result = await pi.exec("magick", args, { signal });
  if (result.killed) throw new Error("Image inspection was cancelled.");
  if (result.code !== 0) {
    throw new Error(`ImageMagick could not inspect the image: ${result.stderr.trim()}`);
  }

  const fields = result.stdout.trim().split(/\s+/).map(Number);
  if (fields.length !== (transparent === undefined ? 2 : 4) || !fields.every(Number.isFinite)) {
    throw new Error("Expected image data for one frame from ImageMagick.");
  }
  const [actualWidth, actualHeight, minAlpha, maxAlpha] = fields;
  if (width !== undefined && (actualWidth !== width || actualHeight !== height)) {
    throw new Error(`Expected ${width}x${height} pixels. Received ${actualWidth}x${actualHeight}.`);
  }
  if (transparent && (minAlpha !== 0 || maxAlpha === 0)) {
    throw new Error("Expected a visible subject and fully transparent background pixels.");
  }
  if (transparent === false && minAlpha !== 1) {
    throw new Error("Expected an opaque image. The file contains transparent or translucent pixels.");
  }
}

export default function agyGenerateImage(pi: CustomToolApi) {
  return {
    name: "agy_generate_image",
    label: "Generate Image with agy",
    description: "Generate one local image with agy. Optionally specify format, exact pixel width and height together, and background transparency. Transparency defaults to PNG unless you select WebP.",
    parameters: pi.zod.object({
      prompt: pi.zod.string().trim().min(1, "Prompt must not be empty"),
      format: pi.zod.enum(FORMATS).optional(),
      width: pi.zod.number().int().min(1).optional(),
      height: pi.zod.number().int().min(1).optional(),
      transparent: pi.zod.boolean().optional(),
    }),

    async execute(
      _toolCallId: string,
      params: ImageRequest,
      _onUpdate: unknown,
      _ctx: unknown,
      signal: AbortSignal,
    ) {
      const format = params.format ?? (params.transparent ? "png" : undefined);
      const prompt = generationPrompt(params, format);

      let agyResult: ExecResult;
      try {
        agyResult = await pi.exec("agy", ["--print", prompt], { signal });
      } catch (error) {
        throw new Error(`agy execution failed while invoking the CLI: ${errorMessage(error)}`);
      }

      if (agyResult.killed) {
        throw new Error("agy execution failed: the CLI process was killed or cancelled.");
      }
      if (agyResult.code !== 0) {
        const stderr = agyResult.stderr.trim();
        throw new Error(
          `agy execution failed with exit code ${agyResult.code ?? "unknown"}${stderr ? `: ${stderr}` : ""}`,
        );
      }

      const output = agyResult.stdout;
      const imagePath = output.split(/\r?\n/).map((line: string) => line.trim()).find((line: string) => {
        return isAbsolute(line) && EXTENSIONS[extname(line).toLowerCase()] !== undefined;
      });
      if (!imagePath) {
        throw new Error(
          "image path parsing failed: agy output contained no absolute .jpg, .jpeg, .png, or .webp path.",
        );
      }

      let resolvedImagePath: string;
      try {
        resolvedImagePath = await fs.realpath(imagePath);
      } catch (error) {
        throw new Error(
          `image file existence validation failed: could not resolve generated path ${imagePath}: ${errorMessage(error)}`,
        );
      }

      let imageStat;
      try {
        imageStat = await fs.stat(resolvedImagePath);
      } catch (error) {
        throw new Error(
          `image file existence validation failed: could not inspect ${resolvedImagePath}: ${errorMessage(error)}`,
        );
      }
      if (!imageStat.isFile()) {
        throw new Error(`image file existence validation failed: ${resolvedImagePath} is not a regular file.`);
      }

      let mimeResult: ExecResult;
      try {
        mimeResult = await pi.exec("file", ["--brief", "--mime-type", "--", resolvedImagePath], { signal });
      } catch (error) {
        throw new Error(`MIME validation failed while invoking file: ${errorMessage(error)}`);
      }
      if (mimeResult.killed) {
        throw new Error("MIME validation failed: the file process was killed or cancelled.");
      }
      if (mimeResult.code !== 0) {
        const stderr = mimeResult.stderr.trim();
        throw new Error(
          `MIME validation failed with exit code ${mimeResult.code ?? "unknown"}${stderr ? `: ${stderr}` : ""}`,
        );
      }

      const mimeType = mimeResult.stdout.trim();
      const extensionFormat = EXTENSIONS[extname(imagePath).toLowerCase()];
      if (mimeType !== `image/${extensionFormat}`) {
        throw new Error(`The file extension indicates ${extensionFormat}. The file contains ${mimeType || "an unknown type"}.`);
      }
      if (format && extensionFormat !== format) {
        throw new Error(`Expected ${format}. Received ${mimeType}.`);
      }
      await checkPixels(pi, resolvedImagePath, params, signal);

      return {
        content: [{ type: "text", text: `Generated image: ${resolvedImagePath} (${mimeType})` }],
        details: { imagePath: resolvedImagePath, mimeType },
      };
    },
  };
}
