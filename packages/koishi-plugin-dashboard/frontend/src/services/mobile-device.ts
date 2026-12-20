export interface PairingInfo {protocol:1;minClientProtocol:1;instanceId:string;name:string;fingerprint:string;validTo:string;address:string;pairingId:string;code:string;expiresAt:number}
export interface DeviceInfo {id:string;name:string;version:string;source:string;boundAt:number;lastSeen:number;revokedAt?:number;current:boolean}
export interface DeviceList {maxDevices:number;canPair:boolean;devices:DeviceInfo[];audits:{at:number;source:string;event:string;deviceId?:string;actorId?:string;ok:boolean}[]}
export interface PairingList {name:string;instanceId:string;fingerprint:string;pairings:{id:string;createdAt:number;expiresAt:number}[]}
export const deviceEvents:Record<string,string>={'pairing.created':'生成配对码','pairing.cancelled':'取消配对码','device.authenticated':'设备登录',
  'migration.authorized':'签发旧设备迁移资格','migration.proved':'旧设备身份核对','migration.failed':'旧设备迁移验证失败','migration.completed':'旧设备已迁入',
  'device.failed':'设备验证失败','device.revoked':'撤销设备','pairing.success':'设备绑定','login.success':'设备认证',
  'web.login':'网页登录','web.admin':'网页管理员验证','device.admin':'设备管理员验证','admin.failed':'管理员验证失败',
  'device.admin_verified':'设备管理员权限已确认','device.policy':'修改设备上限'}
