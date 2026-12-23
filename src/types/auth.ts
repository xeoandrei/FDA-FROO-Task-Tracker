export type UserRole =
  | 'SUPERADMIN'
  | 'ADMIN'
  | 'CLUSTER_DIRECTOR'
  | 'REGIONAL_SUPERVISOR'
  | 'STANDARD'
  | 'RANK_AND_FILE'; // alias for existing saved sessions

export type UserPosition =
  | 'IT Developer'
  | 'Deputy Director General, FROO'
  | 'ODDG-FROO EA'
  | 'ODDG-FROO Staff'
  | 'Cluster Director'
  | 'Regional Supervisor'
  | 'REU - Area Supervisor'
  | 'Food-Drug Regulation Officer (FDRO)'
  | 'Licensing Officer'
  | 'Information Officer'
  | 'Administrative'
  | (string & {});

export type ClusterCode = 'NLC' | 'SLC' | 'VC' | 'MEC' | 'MWC';

export interface ClusterInfo {
  code: ClusterCode;
  name: string;
  fullName: string;
  regions: string[];
}

export type AccountStatus = 'active' | 'inactive' | 'deactivated' | 'pending';

export interface UserAccount {
  id: string;
  username: string;
  password?: string;
  email: string; // strictly ends with @fda.gov.ph
  firstName: string;
  middleInitial: string;
  lastName: string;
  position: UserPosition;
  office: string; // ODDG-FROO or Region Name (e.g., Region NCR)
  cluster?: ClusterCode; // only for Cluster Director
  role: UserRole;
  status: AccountStatus;
  createdAt: string;
  lastLogin?: string;
  lastActivity?: string;
  hasActiveSession?: boolean;
}

export type SystemActionType =
  | 'USER_LOGIN'
  | 'USER_LOGOUT'
  | 'SESSION_TIMEOUT'
  | 'SESSION_REPLACED'
  | 'USER_REGISTERED'
  | 'USER_APPROVED'
  | 'USER_STATUS_CHANGED'
  | 'USER_DELETED'
  | 'USER_UPDATED'
  | 'TASK_CREATED'
  | 'TASK_ASSIGNED'
  | 'TASK_RECEIVED'
  | 'TASK_ROUTED_BACK'
  | 'TASK_STATUS_CHANGED'
  | 'TASK_COMPLETED'
  | 'TASK_DELETED'
  | 'DISPATCH_CREATED'
  | 'DISPATCH_APPROVED'
  | 'DISPATCH_REJECTED'
  | 'DISPATCH_DELETED'
  | 'DOCTRACK_BULK_UPLOAD'
  | 'DOCTRACK_DTN_SEARCH'
  | 'SYSTEM_CONFIG_UPDATED'
  | 'REGIONAL_CONFIG_UPDATED';

export interface SystemLog {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userEmail: string;
  office: string;
  role: UserRole;
  actionType: SystemActionType;
  description: string;
  targetEntityId?: string;
  targetEntityName?: string;
  metadata?: Record<string, unknown>;
}
