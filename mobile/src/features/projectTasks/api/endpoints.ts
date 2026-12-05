/**
 * A team project's tasks: /api/projects/:id/tasks (routes/projects/tasks.js).
 * Reading is for every member; making, changing and deleting for editors
 * (deleting only the task's maker or the owner). A Studio Solution holds no
 * tasks and answers 409. Writes never retry.
 */

import { api } from '@/core/api/client';

import { readTaskAnswer, readTaskBoard } from './readers';
import type { ProjectTask, TaskBoard, TaskInput, TaskPatch } from '../model/types';

const tasksPath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/tasks`;
const taskPath = (projectId: string, taskId: string) => `${tasksPath(projectId)}/${encodeURIComponent(taskId)}`;

/** Every to-do and doing task, and the most recently finished ones. */
export async function listProjectTasks(projectId: string, signal?: AbortSignal): Promise<TaskBoard> {
    return readTaskBoard(await api.get<unknown>(tasksPath(projectId), { signal }));
}

function answered(task: ProjectTask | null): ProjectTask {
    if (!task) throw new Error('The server did not send the task back.');
    return task;
}

export async function createTask(projectId: string, input: TaskInput): Promise<ProjectTask> {
    return answered(readTaskAnswer(await api.post<unknown>(tasksPath(projectId), input)));
}

export async function updateTask(projectId: string, taskId: string, patch: TaskPatch): Promise<ProjectTask> {
    return answered(readTaskAnswer(await api.patch<unknown>(taskPath(projectId, taskId), patch)));
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
    await api.delete<unknown>(taskPath(projectId, taskId));
}
