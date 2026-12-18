import { SCHOOL_DEPARTMENTS } from "./school-departments.js";

export function registerPublicDirectoryRoutes(app, prisma) {
  app.get("/api/events", async (_req, res) => {
    try {
      const events = await prisma.event.findMany({ orderBy: { startsAt: "asc" } });
      return res.json(events);
    } catch (error) {
      console.error("EVENTS ERROR:", error);
      return res.status(500).json({ error: "Unable to load events." });
    }
  });

  app.get("/api/departments", async (_req, res) => {
    try {
      const departments = await prisma.department.findMany({
        where: { name: { in: SCHOOL_DEPARTMENTS } },
        select: { id: true, name: true, description: true, head: true, imageUrl: true },
        orderBy: { name: "asc" }
      });
      const savedByName = new Map(departments.map(department => [department.name, department]));
      return res.json(SCHOOL_DEPARTMENTS.map(name => savedByName.get(name) || {
        id: null,
        name,
        description: null,
        head: null,
        imageUrl: null
      }));
    } catch (error) {
      console.error("DEPARTMENTS ERROR:", error);
      return res.status(500).json({ error: "Unable to load departments." });
    }
  });
}
