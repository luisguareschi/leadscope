import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as TS from "typescript";
import type { JsonObject } from "./types.js";

type TypeScriptApi = typeof TS;

let cachedTs: TypeScriptApi | null | undefined;

function loadTypeScript(): TypeScriptApi | null {
  if (cachedTs !== undefined) return cachedTs;
  try {
    const require = createRequire(import.meta.url);
    cachedTs = require("typescript") as TypeScriptApi;
  } catch {
    cachedTs = null;
  }
  return cachedTs;
}

const MAX_DEPTH = 12;

const JSON_ANY_ALIAS_NAMES = new Set([
  "JsonValue",
  "InputJsonValue",
  "NullableJsonNullValueInput",
]);
const JSON_OBJECT_ALIAS_NAMES = new Set(["JsonObject", "InputJsonObject"]);
const JSON_ARRAY_ALIAS_NAMES = new Set(["JsonArray", "InputJsonArray"]);

const PRIMITIVE_SCHEMA_TYPES = new Set([
  "string",
  "number",
  "integer",
  "boolean",
]);

const cachedSchemasByRoot = new Map<string, Map<string, JsonObject>>();

function defaultBackendRoot(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "../..");
}

function runExtractor(
  ts: TypeScriptApi,
  root: string,
): Map<string, JsonObject> {
  function isUndefinedLike(type: TS.Type): boolean {
    return (
      (type.flags &
        (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) !==
      0
    );
  }

  function isNullType(type: TS.Type): boolean {
    return (type.flags & ts.TypeFlags.Null) !== 0;
  }

  function includesUndefined(type: TS.Type): boolean {
    if (isUndefinedLike(type)) return true;
    if (type.isUnion()) {
      return type.types.some((member) => isUndefinedLike(member));
    }
    return false;
  }

  function stripUndefinedFromType(type: TS.Type): TS.Type | undefined {
    if (isUndefinedLike(type)) return undefined;
    if (type.isUnion()) {
      const remaining = type.types.filter((member) => !isUndefinedLike(member));
      if (remaining.length === 0) return undefined;
      if (remaining.length === 1) return remaining[0];
    }
    return type;
  }

  function isPureFunctionType(type: TS.Type): boolean {
    if (type.getCallSignatures().length === 0) return false;
    const nonSymbolProps = type
      .getProperties()
      .filter((prop) => !String(prop.escapedName).startsWith("__@"));
    return nonSymbolProps.length === 0 && !type.getStringIndexType();
  }

  function isPrivateOrProtected(prop: TS.Symbol): boolean {
    const decl = prop.valueDeclaration;
    if (!decl || !ts.canHaveModifiers(decl)) return false;
    const modifiers = ts.getCombinedModifierFlags(decl);
    return (
      (modifiers & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !==
      0
    );
  }

  function isReadonlyArrayType(type: TS.Type): boolean {
    return type.symbol?.name === "ReadonlyArray";
  }

  function convertTypeToSchema(
    checker: TS.TypeChecker,
    type: TS.Type,
    anchorNode: TS.Node,
    visiting: Set<TS.Type>,
    depth: number,
  ): JsonObject | undefined {
    if (depth >= MAX_DEPTH) return {};

    // Unwrap void / undefined / never
    if (isUndefinedLike(type)) return undefined;

    // Prisma JSON aliases (checked before union/object expansion to avoid recursive JsonValue explosion)
    const aliasName = type.aliasSymbol?.name;
    if (aliasName) {
      if (JSON_ANY_ALIAS_NAMES.has(aliasName)) return {};
      if (JSON_OBJECT_ALIAS_NAMES.has(aliasName)) {
        return { type: "object", additionalProperties: true };
      }
      if (JSON_ARRAY_ALIAS_NAMES.has(aliasName)) {
        return { type: "array" };
      }
    }

    // any / unknown
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
      return {};
    }

    // null
    if (isNullType(type)) {
      return { type: "null" };
    }

    // Primitives (check Boolean BEFORE isUnion because TS represents `boolean` as `true | false`)
    if ((type.flags & ts.TypeFlags.Boolean) !== 0) {
      return { type: "boolean" };
    }
    if ((type.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
      const boolVal = checker.typeToString(type) === "true";
      return { type: "boolean", enum: [boolVal] };
    }
    if (type.isStringLiteral()) {
      return { type: "string", enum: [type.value] };
    }
    if (type.isNumberLiteral()) {
      return { type: "number", enum: [type.value] };
    }
    if (
      (type.flags & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral)) !==
      0
    ) {
      return { type: "string" };
    }
    if ((type.flags & ts.TypeFlags.Number) !== 0) {
      return { type: "number" };
    }
    if (
      (type.flags & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) !==
      0
    ) {
      return { type: "integer" };
    }

    // Unions
    if (type.isUnion()) {
      return convertUnionToSchema(checker, type, anchorNode, visiting, depth);
    }

    // Intersections
    if (type.isIntersection()) {
      return convertIntersectionToSchema(
        checker,
        type,
        anchorNode,
        visiting,
        depth,
      );
    }

    // Built-in named object types
    const symbolName = type.symbol?.name;
    if (symbolName === "Date") {
      return { type: "string", format: "date-time" };
    }
    if (
      symbolName === "Buffer" ||
      symbolName === "Uint8Array" ||
      symbolName === "ArrayBuffer"
    ) {
      return { type: "string", format: "binary" };
    }
    if (symbolName === "URL") {
      return { type: "string", format: "uri" };
    }
    if (symbolName === "RegExp") {
      return { type: "string" };
    }

    if (visiting.has(type)) return {};
    visiting.add(type);
    try {
      // Tuples
      if (checker.isTupleType(type)) {
        const typeArgs = checker.getTypeArguments(type as TS.TypeReference);
        const prefixItems = typeArgs.map(
          (arg) =>
            convertTypeToSchema(
              checker,
              arg,
              anchorNode,
              visiting,
              depth + 1,
            ) ?? {},
        );
        return { type: "array", prefixItems };
      }

      // Arrays and ReadonlyArrays
      if (checker.isArrayType(type) || isReadonlyArrayType(type)) {
        const typeArgs = checker.getTypeArguments(type as TS.TypeReference);
        const elemType = typeArgs[0] ?? type.getNumberIndexType();
        const items = elemType
          ? (convertTypeToSchema(
              checker,
              elemType,
              anchorNode,
              visiting,
              depth + 1,
            ) ?? {})
          : {};
        return { type: "array", items };
      }

      // Plain objects, interfaces, mapped types, Record<K, V>
      return convertObjectToSchema(checker, type, anchorNode, visiting, depth);
    } finally {
      visiting.delete(type);
    }
  }

  function makeNullableSchema(schema: JsonObject): JsonObject {
    if (
      typeof schema.type === "string" &&
      PRIMITIVE_SCHEMA_TYPES.has(schema.type) &&
      !("enum" in schema)
    ) {
      return { ...schema, type: [schema.type, "null"] };
    }
    return { anyOf: [schema, { type: "null" }] };
  }

  function convertUnionToSchema(
    checker: TS.TypeChecker,
    type: TS.UnionType,
    anchorNode: TS.Node,
    visiting: Set<TS.Type>,
    depth: number,
  ): JsonObject | undefined {
    if (visiting.has(type)) return {};
    visiting.add(type);
    try {
      let isNullable = false;
      let hasTrue = false;
      let hasFalse = false;
      const otherMembers: TS.Type[] = [];

      for (const member of type.types) {
        if (isUndefinedLike(member)) continue;
        if (isNullType(member)) {
          isNullable = true;
          continue;
        }
        if ((member.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
          if (checker.typeToString(member) === "true") {
            hasTrue = true;
          } else {
            hasFalse = true;
          }
          continue;
        }
        otherMembers.push(member);
      }

      const collapsedBoolean = hasTrue && hasFalse;

      // Only null remained
      if (otherMembers.length === 0 && !hasTrue && !hasFalse) {
        return isNullable ? { type: "null" } : undefined;
      }

      // Pure boolean (from `true | false | null` or `boolean | null`)
      if (otherMembers.length === 0 && collapsedBoolean) {
        return isNullable ? { type: ["boolean", "null"] } : { type: "boolean" };
      }

      // Single boolean literal (only `true` or only `false`)
      if (otherMembers.length === 0 && (hasTrue || hasFalse)) {
        const schema: JsonObject = { type: "boolean", enum: [hasTrue] };
        return isNullable ? makeNullableSchema(schema) : schema;
      }

      // Pure string literal union (including Prisma string enums)
      if (
        !hasTrue &&
        !hasFalse &&
        otherMembers.every((member) => member.isStringLiteral())
      ) {
        const values = [
          ...new Set(
            otherMembers.map(
              (member) => (member as TS.StringLiteralType).value,
            ),
          ),
        ];
        const schema: JsonObject = { type: "string", enum: values };
        return isNullable ? makeNullableSchema(schema) : schema;
      }

      // Pure number literal union
      if (
        !hasTrue &&
        !hasFalse &&
        otherMembers.every((member) => member.isNumberLiteral())
      ) {
        const values = [
          ...new Set(
            otherMembers.map(
              (member) => (member as TS.NumberLiteralType).value,
            ),
          ),
        ];
        const schema: JsonObject = { type: "number", enum: values };
        return isNullable ? makeNullableSchema(schema) : schema;
      }

      // Mixed union: group homogeneous literal runs and convert remaining members
      const schemas: JsonObject[] = [];
      const stringLiterals: string[] = [];
      const numberLiterals: number[] = [];
      let hasGenericString = false;
      let hasGenericNumber = false;
      let hasGenericBoolean = collapsedBoolean;

      for (const member of otherMembers) {
        if ((member.flags & ts.TypeFlags.String) !== 0) {
          hasGenericString = true;
        } else if ((member.flags & ts.TypeFlags.Number) !== 0) {
          hasGenericNumber = true;
        } else if ((member.flags & ts.TypeFlags.Boolean) !== 0) {
          hasGenericBoolean = true;
        }
      }

      if (hasGenericBoolean) {
        schemas.push({ type: "boolean" });
      } else if (hasTrue || hasFalse) {
        schemas.push({ type: "boolean", enum: [hasTrue] });
      }

      for (const member of otherMembers) {
        if (member.isStringLiteral()) {
          if (!hasGenericString) stringLiterals.push(member.value);
          continue;
        }
        if (member.isNumberLiteral()) {
          if (!hasGenericNumber) numberLiterals.push(member.value);
          continue;
        }
        if ((member.flags & ts.TypeFlags.Boolean) !== 0 && hasGenericBoolean) {
          continue;
        }
        const converted = convertTypeToSchema(
          checker,
          member,
          anchorNode,
          visiting,
          depth + 1,
        );
        if (converted !== undefined) {
          schemas.push(converted);
        }
      }

      if (stringLiterals.length > 0) {
        schemas.push({ type: "string", enum: [...new Set(stringLiterals)] });
      }
      if (numberLiterals.length > 0) {
        schemas.push({ type: "number", enum: [...new Set(numberLiterals)] });
      }

      // Deduplicate identical member schemas
      const seen = new Set<string>();
      const unique: JsonObject[] = [];
      for (const schema of schemas) {
        const key = JSON.stringify(schema);
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(schema);
      }

      if (unique.length === 0) {
        return isNullable ? { type: "null" } : undefined;
      }

      if (unique.length === 1) {
        const only = unique[0]!;
        return isNullable ? makeNullableSchema(only) : only;
      }

      return {
        anyOf: isNullable ? [...unique, { type: "null" }] : unique,
      };
    } finally {
      visiting.delete(type);
    }
  }

  function convertIntersectionToSchema(
    checker: TS.TypeChecker,
    type: TS.IntersectionType,
    anchorNode: TS.Node,
    visiting: Set<TS.Type>,
    depth: number,
  ): JsonObject | undefined {
    if (visiting.has(type)) return {};
    visiting.add(type);
    try {
      // Branded primitives like `string & { __brand: "id" }`
      for (const member of type.types) {
        if (
          (member.flags &
            (ts.TypeFlags.String |
              ts.TypeFlags.Number |
              ts.TypeFlags.Boolean)) !==
          0
        ) {
          return convertTypeToSchema(
            checker,
            member,
            anchorNode,
            visiting,
            depth + 1,
          );
        }
      }

      // Object-like intersections: TypeScript merges properties across constituents
      const hasObjectShape =
        type.getProperties().length > 0 || Boolean(type.getStringIndexType());
      if (hasObjectShape) {
        return convertObjectToSchema(
          checker,
          type,
          anchorNode,
          visiting,
          depth,
        );
      }

      const parts: JsonObject[] = [];
      for (const member of type.types) {
        const converted = convertTypeToSchema(
          checker,
          member,
          anchorNode,
          visiting,
          depth + 1,
        );
        if (converted !== undefined) parts.push(converted);
      }
      if (parts.length === 0) return {};
      if (parts.length === 1) return parts[0];
      return { allOf: parts };
    } finally {
      visiting.delete(type);
    }
  }

  function convertObjectToSchema(
    checker: TS.TypeChecker,
    type: TS.Type,
    anchorNode: TS.Node,
    visiting: Set<TS.Type>,
    depth: number,
  ): JsonObject {
    const properties: Record<string, JsonObject> = {};
    const required: string[] = [];

    for (const prop of type.getProperties()) {
      // Skip symbol-keyed, method, and private/protected properties
      if (String(prop.escapedName).startsWith("__@")) continue;
      if ((prop.flags & ts.SymbolFlags.Method) !== 0) continue;
      if (isPrivateOrProtected(prop)) continue;

      const propType = checker.getTypeOfSymbolAtLocation(prop, anchorNode);
      const isOptional =
        (prop.flags & ts.SymbolFlags.Optional) !== 0 ||
        includesUndefined(propType);
      const stripped = stripUndefinedFromType(propType);
      if (!stripped) continue;
      if (isPureFunctionType(stripped)) continue;

      const propSchema = convertTypeToSchema(
        checker,
        stripped,
        anchorNode,
        visiting,
        depth + 1,
      );
      if (propSchema === undefined) continue;

      properties[prop.name] = propSchema;
      if (!isOptional) {
        required.push(prop.name);
      }
    }

    const indexType = type.getStringIndexType() ?? type.getNumberIndexType();
    const hasProps = Object.keys(properties).length > 0;

    if (!hasProps && indexType) {
      return {
        type: "object",
        additionalProperties:
          convertTypeToSchema(
            checker,
            indexType,
            anchorNode,
            visiting,
            depth + 1,
          ) ?? {},
      };
    }

    if (hasProps) {
      const out: JsonObject = { type: "object", properties };
      if (required.length > 0) out.required = required;
      if (indexType) {
        out.additionalProperties =
          convertTypeToSchema(
            checker,
            indexType,
            anchorNode,
            visiting,
            depth + 1,
          ) ?? {};
      }
      return out;
    }

    return { type: "object" };
  }

  function getPropertyNameText(name: TS.PropertyName): string | undefined {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
      return name.text;
    }
    return undefined;
  }

  function isDefineEndpointCall(node: TS.CallExpression): boolean {
    if (ts.isIdentifier(node.expression)) {
      return node.expression.text === "defineEndpoint";
    }
    if (ts.isPropertyAccessExpression(node.expression)) {
      return node.expression.name.text === "defineEndpoint";
    }
    return false;
  }

  function extractHandlerSignature(
    checker: TS.TypeChecker,
    optionsObj: TS.ObjectLiteralExpression,
  ): TS.Signature | undefined {
    for (const prop of optionsObj.properties) {
      if (ts.isMethodDeclaration(prop)) {
        if (getPropertyNameText(prop.name) !== "handler") continue;
        return checker.getSignatureFromDeclaration(prop);
      }
      if (ts.isPropertyAssignment(prop)) {
        if (getPropertyNameText(prop.name) !== "handler") continue;
        const init = prop.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          return checker.getSignatureFromDeclaration(init);
        }
        return checker.getTypeAtLocation(init).getCallSignatures()[0];
      }
      if (ts.isShorthandPropertyAssignment(prop)) {
        if (prop.name.text !== "handler") continue;
        return checker.getTypeAtLocation(prop.name).getCallSignatures()[0];
      }
    }
    return undefined;
  }

  const schemas = new Map<string, JsonObject>();
  const tsconfigPath = path.join(root, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) {
    return schemas;
  }

  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (configFile.error) {
    return schemas;
  }

  const parsed = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    root,
    { noEmit: true },
    tsconfigPath,
  );

  const srcDir = path.resolve(root, "src") + path.sep;
  const srcFiles = parsed.fileNames.filter((fileName) =>
    path.resolve(fileName).startsWith(srcDir),
  );

  const program = ts.createProgram({
    rootNames: srcFiles,
    options: { ...parsed.options, noEmit: true },
  });
  const checker = program.getTypeChecker();

  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile) continue;
    if (!path.resolve(sourceFile.fileName).startsWith(srcDir)) continue;

    const visit = (node: TS.Node): void => {
      if (ts.isCallExpression(node) && isDefineEndpointCall(node)) {
        const [idArg, optionsArg] = node.arguments;
        if (
          idArg &&
          (ts.isStringLiteral(idArg) ||
            ts.isNoSubstitutionTemplateLiteral(idArg)) &&
          optionsArg &&
          ts.isObjectLiteralExpression(optionsArg)
        ) {
          const signature = extractHandlerSignature(checker, optionsArg);
          if (signature) {
            const returnType = checker.getReturnTypeOfSignature(signature);
            const awaited = checker.getAwaitedType(returnType) ?? returnType;
            const schema = convertTypeToSchema(
              checker,
              awaited,
              node,
              new Set<TS.Type>(),
              0,
            );
            if (schema !== undefined) {
              schemas.set(idArg.text, schema);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  return schemas;
}

/**
 * Inspects all `defineEndpoint("operationId", { ..., handler })` calls in `src/`
 * using the TypeScript type checker and extracts OpenAPI 3.1 JSON Schemas from
 * each handler's inferred return type. Cached lazily per backend root.
 */
export function extractResponseSchemas(
  backendRoot?: string,
): Map<string, JsonObject> {
  const root = path.resolve(backendRoot ?? defaultBackendRoot());
  const cached = cachedSchemasByRoot.get(root);
  if (cached) return cached;

  const tsApi = loadTypeScript();
  const schemas = tsApi
    ? runExtractor(tsApi, root)
    : new Map<string, JsonObject>();
  cachedSchemasByRoot.set(root, schemas);
  return schemas;
}
