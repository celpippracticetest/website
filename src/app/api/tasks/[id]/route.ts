import { ensureCmsAdmin } from "@/lib/cms/ensure-admin";
import documentsClient from "@/lib/appDocumentsClient";
import { TaskSchemaDto } from "@/models/tasks.model";
import { TaskRepository } from "@/repositories/tasks.repo";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const taskRepo = new TaskRepository(documentsClient);
    const task = await taskRepo.findTaskById(id);

    if (!task) {
        return NextResponse.json({ message: "Task not found" }, { status: 404 });
    }

    // CMS-only (the task editor is the only caller). Fail with 401/403 rather than returning
    // the task without its grading prompts: the editor would show empty prompts and a save
    // would overwrite the real ones.
    const gate = await ensureCmsAdmin();
    if (!gate.ok) return gate.response;

    return NextResponse.json(task, { status: 200 });
}

export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
  // CMS-only: content can be changed (and full exam content read) by admins only.
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
    const { id } = await params;
    const body = await req.json();

    // Validate partial update
    const taskParser = TaskSchemaDto.omit({ id: true }).partial().safeParse(body);

    if (!taskParser.success) {
        return NextResponse.json({ message: taskParser.error }, { status: 400 });
    }

    const taskRepo = new TaskRepository(documentsClient);
    const updatedTask = await taskRepo.updateTask(id, taskParser.data);

    if (!updatedTask) {
        return NextResponse.json({ message: "Task not found or update failed" }, { status: 404 });
    }

    return NextResponse.json(updatedTask, { status: 200 });
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
  // CMS-only: content can be changed (and full exam content read) by admins only.
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
    const { id } = await params;
    const taskRepo = new TaskRepository(documentsClient);
    await taskRepo.deleteTask(id);

    return NextResponse.json({ message: "Task deleted successfully" }, { status: 200 });
}
