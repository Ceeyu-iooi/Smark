import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { powershell, runtimeRoot } from "./project.mjs";

const vault=resolve(runtimeRoot,"demo-accounts.dpapi");

// Use the Windows user's data protection scope. No plaintext in process arguments or files.
async function protect(value, decrypt=false) {
  const operation=decrypt?"Unprotect":"Protect";
  const result=await powershell(`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result=[Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Convert]::ToBase64String($result))
  `,{input:value.toString("base64"),check:false});
  if(result.code!==0||!result.stdout.length)throw new Error("无法访问本机初始账号，请使用首次部署的 Windows 账户。");
  return Buffer.from(result.stdout.toString(),"base64");
}

export async function initialAccounts(){
  const bytes=await readFile(vault).catch(error=>{
    if(error.code==="ENOENT")throw new Error("本机没有初始账号文件。已有数据库不会重置密码。");
    throw error;
  });
  return JSON.parse((await protect(bytes,true)).toString("utf8"));
}

export async function provisionAccounts(mysql){
  const query=async sql=>{
    const result=await mysql(["-N","-B","semanote","--execute="+sql]);
    if(result.code!==0)throw new Error("无法确认本机账号状态，请检查本项目的数据库。");
    return Number(result.stdout.toString().trim());
  };
  if(await query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='workspaceUser'") &&
     await query("SELECT COUNT(*) FROM workspaceUser"))return {};
  const generated={admin:randomBytes(18).toString("base64url"),member:randomBytes(18).toString("base64url")};
  try{
    await writeFile(vault,await protect(Buffer.from(JSON.stringify(generated))),{flag:"wx",mode:0o600});
  }catch(error){
    if(error.code!=="EEXIST")throw error;
  }
  // If the first boot was interrupted, reuse the exact pair already delivered to this machine.
  const accounts=await initialAccounts();
  return {SEMANOTE_BOOTSTRAP_PASSWORD:accounts.admin,SEMANOTE_DEMO_MEMBER_PASSWORD:accounts.member};
}

export async function showAccounts(){
  if(!process.stdout.isTTY)throw new Error("请在本机交互终端运行，不可重定向初始密码。");
  const accounts=await initialAccounts();
  console.log("仅供本机首次登录。修改后的密码不会在此显示。");
  for(const name of ["admin","member"])console.log(name+"   "+accounts[name]);
}
