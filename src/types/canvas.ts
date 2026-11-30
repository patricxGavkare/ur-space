export type NodeType = 
  | 'sticky' 
  | 'todo' 
  | 'habit' 
  | 'fileLink' 
  | 'groupZone';

export interface StickyData {
  title: string;
  content: string;
  color: 'yellow' | 'blue' | 'green' | 'purple' | 'pink';
  updatedAt?: string;
}

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface TodoData {
  title: string;
  items: TodoItem[];
  updatedAt?: string;
}

export interface HabitDay {
  date: string; // YYYY-MM-DD
  completed: boolean;
}

export interface HabitItem {
  id: string;
  name: string;
  days: Record<string, boolean>; // date -> completed
  streak: number;
}

export interface HabitData {
  title: string;
  habits: HabitItem[];
  updatedAt?: string;
}

export interface FileLinkData {
  fileName: string;
  filePath: string;
  fileType: 'pdf' | 'word' | 'code' | 'image' | 'generic';
  note?: string;
  updatedAt?: string;
}

export interface GroupZoneData {
  label: string; // e.g., "2nd Year", "Semester 4", "Project X"
  description?: string;
  color: string;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  action: string;
  targetNodeId?: string;
}
