import express, {type Express} from "express";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {extname,relative,resolve,sep} from "node:path";
import {isStaging} from "../config/staging.js";

/** À appeler après les routes API et avant notFoundMiddleware. */
export function serveFrontend(app:Express):void {
 if(process.env.NODE_ENV!=="production")return;
 const directory=process.env.FRONTEND_DIST_DIR
  ?resolve(process.env.FRONTEND_DIST_DIR)
  :fileURLToPath(new URL("../../../web/dist/",import.meta.url));
 const index=resolve(directory,"index.html");
 if(!existsSync(index))throw new Error("Frontend absent : compiler apps/web avant de démarrer l’API.");
 const staticFiles=express.static(directory,{
  index:false,
  maxAge:0,
  setHeaders(response,filePath){
   const assetPath=relative(directory,filePath).split(sep).join("/");
   // Only fingerprinted Vite assets are safe to cache across releases.
   if(isStaging()) response.setHeader("Cache-Control","private, no-store");
   else if(/^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|png|jpe?g|webp|avif|svg|gif|ico)$/i.test(assetPath)){
    response.setHeader("Cache-Control","public, max-age=31536000, immutable");
   } else if(assetPath==="index.html"){
    response.setHeader("Cache-Control","no-cache");
   }
  },
 });
 app.use((request,response,next)=>{
  if(request.path==="/api"||request.path.startsWith("/api/"))return next();
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; font-src 'self' data:; object-src 'none'; frame-src 'self' blob: https:; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
  // Encoded variants are implementation details and may only be served through
  // HTTP content negotiation on their original fingerprinted URL.
  if (/^\/assets\/[^/]+\.(js|css)\.(br|gz)$/i.test(request.path)) return next();
  if (["GET","HEAD"].includes(request.method) && /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(js|css)$/i.test(request.path)) {
   response.vary("Accept-Encoding");
   const original=resolve(directory,"."+request.path);
   if (!request.headers.range && existsSync(original)) {
    const variants: Record<string,string> = {};
    if (existsSync(original+".br")) variants.br=original+".br";
    if (existsSync(original+".gz")) variants.gzip=original+".gz";
    const encoding=request.acceptsEncodings(...Object.keys(variants),"identity");
    if (encoding && variants[encoding]) {
     response.type(extname(original));
     response.setHeader("Content-Encoding",encoding);
     response.setHeader("Cache-Control",isStaging()?"private, no-store":"public, max-age=31536000, immutable");
     return response.sendFile(variants[encoding], {acceptRanges:false}, error=>{if(error)next(error);});
    }
   }
  }
  staticFiles(request,response,next);
 });
 app.get("/{*page}",(request,response,next)=>{
  if(request.path==="/api"||request.path.startsWith("/api/")||extname(request.path)||!request.accepts("html"))return next();
  response.setHeader("Cache-Control",isStaging()?"private, no-store":"no-cache");
  response.sendFile(index);
 });
}
