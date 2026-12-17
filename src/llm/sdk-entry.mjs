// Bundled by `npm run build` into src/vendor/sdk.js (a classic script), so the popup
// and the service worker get the official SDKs as globalThis.TLSDK.
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";

globalThis.TLSDK = { Anthropic, GoogleGenAI };
