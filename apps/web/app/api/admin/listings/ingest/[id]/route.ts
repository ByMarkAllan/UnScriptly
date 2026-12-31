import {status} from "../../../../../../src/admin";
export const runtime="nodejs";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){return status(req,(await params).id)}
