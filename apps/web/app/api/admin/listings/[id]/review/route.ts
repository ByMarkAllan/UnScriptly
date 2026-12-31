import {transition} from "../../../../../../src/admin";
export const runtime="nodejs";
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){return transition(req,(await params).id,false)}
