// Deploy with JWT checking off: the database proves itself with the key in Vault instead.
import nodemailer from "npm:nodemailer@11.4.1";
import {handle} from "./handler.js";
// Supabase blocks ports 25 and 587, so this uses 465.
const gmail=(auth:{user:string,pass:string})=>nodemailer.createTransport({host:"smtp.gmail.com",port:465,secure:true,auth,connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000});
Deno.serve((req)=>handle(req,(name:string)=>Deno.env.get(name),gmail));
