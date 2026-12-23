export type TaskStatus = 'Open' | 'In Progress' | 'Completed' | 'Overdue';

export type TaskPriority = 'Normal' | 'Urgent' | 'Low' | 'Medium' | 'High';

export interface ActivityItem {
  id: string;
  action: string;
  actor: string;
  actorOffice?: string;
  date: string;
  notes?: string;
  newStatus?: TaskStatus;
}

export type DispatchStatus =
  | 'Draft'
  | 'Pending RFO Approval'
  | 'Pending REU Approval'
  | 'Pending ODDG FROO Approval'
  | 'Pending Regional Supervisor Approval'
  | 'Pending ODDG Approval'
  | 'Approved'
  | 'Disapproved'
  | 'Rejected';

export interface DispatchSlip {
  id: string;
  taskId: string;
  ctrlNo: string;
  dispatchDate: string;
  establishments: string[];
  locations: string[];
  targetDates?: string[];
  purposes: {
    inspection: boolean;
    postMarketSurveillance: boolean;
    attendanceToMeeting: boolean;
    investigation: boolean;
    witnessForDestruction: boolean;
  };
  othersPurpose: string;
  timeOfArrival: string;
  teamLeader: string;
  teamMembers: string;
  driver: string;
  vehiclePlateNumber: string;
  recommendedBy: {
    name: string;
    title: string;
    signatureDataUrl?: string;
    signedBy?: string;
    signedAt?: string;
  };
  approvedBy: {
    name: string;
    title: string;
    signatureDataUrl?: string;
    signatureDate?: string;
    signedBy?: string;
    signedAt?: string;
  };
  status: DispatchStatus;
  createdAt: string;
  createdBy?: string;
  createdByUserEmail?: string;
  createdByUserRole?: string;
  rejectionReason?: string;
}

export interface Task {
  id: string;
  dtn?: string; // 14-digit Document Tracking Number
  taskTitle: string;
  category: string;
  origin: string;
  originDetails?: string; // Description when Origin is 'Others'
  assignedTo: string;
  assignedOffice?: string;
  assignedUserEmail?: string;
  region: string;
  dueDate: string;
  dueEndDate?: string;
  scheduledDate?: string;
  location?: string;
  description?: string;
  outcome?: string;
  remarks?: string;
  status: TaskStatus;
  priority: TaskPriority;
  createdAt: string;
  createdBy: string;
  receivedAt?: string;
  receivedBy?: string;
  completedAt?: string;
  completedBy?: string;
  activityHistory: ActivityItem[];
  dispatchSlips?: DispatchSlip[];
}

export interface FrooOffice {
  id: string;
  code: string;
  name: string;
  shortLabel: string;
  coverage: string;
  defaultPersonnel: string[];
}

export interface FrooUserPersona {
  name: string;
  role: string;
  officeId: string;
  officeName: string;
  email: string;
}
