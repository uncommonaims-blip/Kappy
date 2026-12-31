// Deploy with JWT checking off: the database proves itself with the key in Vault instead.
import {clearPhotos} from "./handler.js";
Deno.serve((req)=>clearPhotos(req,(name:string)=>Deno.env.get(name)));
