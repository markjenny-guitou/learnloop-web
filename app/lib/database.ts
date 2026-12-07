import Dexie, { type Table } from 'dexie'
import type { Course, Material, Chunk, Task, Note, LearningEvent, PlanAdjustment } from '../../shared/types'
import type { QuizSession } from '../../shared/quiz'
import type { RetrievalCase } from '../../shared/evaluation'
import type { LabSession } from '../../shared/practice-lab'
import type { LabMaterialVersion } from '../../shared/lab-evidence'

class LearningDatabase extends Dexie {
  courses!: Table<Course, string>
  materials!: Table<Material, string>
  chunks!: Table<Chunk, string>
  tasks!: Table<Task, string>
  notes!: Table<Note, string>
  events!: Table<LearningEvent, string>
  adjustments!: Table<PlanAdjustment, string>
  quizzes!: Table<QuizSession, string>
  evaluations!: Table<RetrievalCase, string>
  labSessions!: Table<LabSession, string>
  labMaterialVersions!: Table<LabMaterialVersion, string>
  constructor() {
    super('learnloop-v1')
    this.version(1).stores({
      courses: 'id,createdAt', materials: 'id,courseId,createdAt', chunks: 'id,documentId,courseId',
      tasks: 'id,courseId,date', notes: 'id,courseId,createdAt', events: 'id,courseId,createdAt'
    })
    this.version(2).stores({ adjustments: 'id,courseId,status,createdAt' })
    this.version(3).stores({ quizzes: 'id,courseId,createdAt,status' })
    this.version(4).stores({ evaluations: 'id,courseId,createdAt' })
    this.version(5).stores({ labSessions: 'id,courseId,materialId,updatedAt' })
    this.version(6).stores({ labMaterialVersions: 'previousId,courseId,replacementId' })
  }
}
export const db = new LearningDatabase()

export async function removeMaterial(id: string) {
  await db.transaction('rw', [db.materials, db.chunks, db.tasks, db.quizzes, db.labSessions], async () => {
    await db.materials.delete(id)
    await db.chunks.where('documentId').equals(id).delete()
    await db.tasks.filter(task => task.documentId === id).delete()
    await db.quizzes.filter(quiz => quiz.sources.some(s => s.documentId === id)).delete()
    await db.labSessions.where('materialId').equals(id).delete()
  })
}
