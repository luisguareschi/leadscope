import { z } from "zod";
import {
  fileParamsSchema,
  folderParamsSchema,
  folderRefSchema,
} from "../../features/knowledge/knowledge-params.js";
import {
  binaryFileSchema,
  errorResponseSchema,
  knowledgeFileDtoSchema,
  knowledgeFolderDtoSchema,
  knowledgeVisibilitySchema,
} from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const listKnowledgeResponseSchema = z.object({
  folders: z.array(knowledgeFolderDtoSchema),
  files: z.array(knowledgeFileDtoSchema),
  usage: z.object({
    usedChars: z.number().int(),
    maxFileBytes: z.number().int(),
    maxCharsPerFile: z.number().int(),
    maxCharsTotal: z.number().int(),
  }),
  acceptedExtensions: z.array(z.string()),
});

const uploadKnowledgeBodySchema = z.object({
  file: binaryFileSchema.meta({
    description:
      "Documento o imagen a subir (PDF, Office, texto o JPG/PNG/WebP).",
  }),
  folderId: z.string().max(64).optional().meta({
    description:
      "ID de la carpeta destino. Si se omite o queda vacío, sube a la raíz.",
  }),
  visibility: knowledgeVisibilitySchema.optional().meta({
    description:
      "`internal` (solo conocimiento, por defecto para documentos) o `public` (enviable a leads; obligatorio para imágenes).",
  }),
  includeInPrompt: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
  description: z.string().max(300).optional(),
});

const replaceKnowledgeBodySchema = z.object({
  file: binaryFileSchema.meta({
    description: "Nueva versión binaria del archivo.",
  }),
});

const updateKnowledgeFileBodySchema = z.strictObject({
  name: z.string().max(400).optional(),
  folderId: folderRefSchema.optional(),
  visibility: knowledgeVisibilitySchema.optional(),
  includeInPrompt: z.boolean().optional(),
  description: z.string().max(300).nullable().optional(),
});

const uploadKnowledgeResponseSchema = z.object({
  file: knowledgeFileDtoSchema,
  replaced: z.boolean(),
});

export const knowledgeSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/knowledge/files",
    tag: "Knowledge",
    summary: "Listar archivos y carpetas de conocimiento",
    description:
      "Devuelve todas las carpetas y archivos de la empresa, el uso actual de caracteres frente a los límites configurados y las extensiones aceptadas.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Árbol plano de carpetas, archivos y cuota.",
        schema: listKnowledgeResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/knowledge/files/{id}",
    tag: "Knowledge",
    summary: "Obtener detalle y texto extraído de un archivo",
    auth: "companyAccess",
    params: fileParamsSchema,
    responses: {
      200: {
        description: "Metadatos y texto extraído del archivo.",
        schema: z.object({
          file: knowledgeFileDtoSchema.extend({ text: z.string() }),
        }),
      },
      404: {
        description: "Archivo no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/knowledge/files/{id}/download",
    tag: "Knowledge",
    summary: "Descargar archivo original de conocimiento",
    auth: "companyAccess",
    params: fileParamsSchema,
    responses: {
      200: {
        description: "Contenido binario original almacenado.",
        contentType: "application/octet-stream",
      },
      404: {
        description: "Archivo original no disponible.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/knowledge/files",
    tag: "Knowledge",
    summary: "Subir archivo de conocimiento",
    description:
      "Sube un archivo en `multipart/form-data`. Si ya existe otro con el mismo nombre (sin distinguir mayúsculas) en la misma carpeta, reemplaza su contenido y responde `200`; si es nuevo, responde `201`.",
    auth: "companyAccess",
    body: {
      contentType: "multipart/form-data",
      schema: uploadKnowledgeBodySchema,
    },
    responses: {
      200: {
        description: "Archivo existente reemplazado por nombre.",
        schema: uploadKnowledgeResponseSchema,
      },
      201: {
        description: "Archivo nuevo creado.",
        schema: uploadKnowledgeResponseSchema,
      },
      404: {
        description: "Carpeta destino no encontrada.",
        schema: errorResponseSchema,
      },
      413: {
        description: "El archivo supera el tamaño máximo configurado.",
        schema: errorResponseSchema,
      },
      422: {
        description:
          "Formato no soportado, archivo sin texto para visibilidad interna o límite de caracteres excedido.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/knowledge/files/{id}",
    tag: "Knowledge",
    summary: "Reemplazar contenido de un archivo",
    description:
      "Reemplaza el binario y el texto extraído de un archivo existente preservando su carpeta y configuración.",
    auth: "companyAccess",
    params: fileParamsSchema,
    body: {
      contentType: "multipart/form-data",
      schema: replaceKnowledgeBodySchema,
    },
    responses: {
      200: {
        description: "Archivo reemplazado.",
        schema: uploadKnowledgeResponseSchema,
      },
      404: {
        description: "Archivo no encontrado.",
        schema: errorResponseSchema,
      },
      413: {
        description: "El archivo supera el tamaño máximo configurado.",
        schema: errorResponseSchema,
      },
      422: {
        description:
          "Formato incompatible, archivo sin texto o límite de caracteres excedido.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "patch",
    path: "/internal/knowledge/files/{id}",
    tag: "Knowledge",
    summary: "Actualizar metadatos de un archivo",
    description:
      "Permite renombrar, mover de carpeta, cambiar visibilidad (`internal`/`public`), incluir/excluir del prompt o editar la descripción.",
    auth: "companyAccess",
    params: fileParamsSchema,
    body: {
      schema: updateKnowledgeFileBodySchema,
    },
    responses: {
      200: {
        description: "Archivo actualizado.",
        schema: z.object({ file: knowledgeFileDtoSchema }),
      },
      404: {
        description: "Archivo o carpeta destino no encontrado.",
        schema: errorResponseSchema,
      },
      409: {
        description:
          "Ya existe un archivo con ese nombre en la carpeta destino.",
        schema: errorResponseSchema,
      },
      422: {
        description:
          "Combinación de visibilidad o límite de caracteres inválida.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/knowledge/files/{id}",
    tag: "Knowledge",
    summary: "Eliminar archivo de conocimiento",
    auth: "companyAccess",
    params: fileParamsSchema,
    responses: {
      204: {
        description: "Archivo eliminado.",
      },
      404: {
        description: "Archivo no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/knowledge/folders",
    tag: "Knowledge",
    summary: "Crear carpeta de conocimiento",
    auth: "companyAccess",
    body: {
      schema: z.strictObject({
        name: z.string().max(400),
        parentId: folderRefSchema.default(null),
      }),
    },
    responses: {
      201: {
        description: "Carpeta creada.",
        schema: z.object({ folder: knowledgeFolderDtoSchema }),
      },
      404: {
        description: "Carpeta padre no encontrada.",
        schema: errorResponseSchema,
      },
      409: {
        description: "Ya existe una carpeta con ese nombre en el mismo nivel.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "patch",
    path: "/internal/knowledge/folders/{id}",
    tag: "Knowledge",
    summary: "Renombrar o mover carpeta de conocimiento",
    auth: "companyAccess",
    params: folderParamsSchema,
    body: {
      schema: z.strictObject({
        name: z.string().max(400).optional(),
        parentId: folderRefSchema.optional(),
      }),
    },
    responses: {
      200: {
        description: "Carpeta actualizada.",
        schema: z.object({ folder: knowledgeFolderDtoSchema }),
      },
      404: {
        description: "Carpeta o carpeta padre no encontrada.",
        schema: errorResponseSchema,
      },
      409: {
        description:
          "Conflicto de nombre o intento de mover la carpeta dentro de sí misma.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/knowledge/folders/{id}",
    tag: "Knowledge",
    summary: "Eliminar carpeta de conocimiento",
    description:
      "Elimina la carpeta junto con todas sus subcarpetas y archivos contenidos en cascada.",
    auth: "companyAccess",
    params: folderParamsSchema,
    responses: {
      200: {
        description: "Cantidad de carpetas y archivos eliminados.",
        schema: z.object({
          deletedFolders: z.number().int(),
          deletedFiles: z.number().int(),
        }),
      },
      404: {
        description: "Carpeta no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
];
