const {
    createProject,
    getAllProjects,
    getProject,
    updateProject,
    deleteProject,
    getProjectIssues,
    activeProject,
    changeProjectTeam,
} = require("../controllers/project.controller.js");

const { protect, restrictTo } = require("../middlewares/auth.middleware.js");

const router = require("express").Router();

// ----------------------
// Project Routes
// ----------------------

// team_lead: Create new project
// Admin: get all projects
// POST /api/v1/projects      → create project
// GET  /api/v1/projects     → get all projects
router.route("/")
    .post(restrictTo('team_lead'), createProject)
    .get(restrictTo('admin'), getAllProjects)

// admin/ team_lead/ member: get a particular project by id;
// (admin/ team_lead): team_lead can update only (titile, description, status)
// admin: delete a project by id
// GET /api/v1/projects/:id → get a project
// PATCH /api/v1/projects/:id → update a project
// DELETE /api/v1/projects/:id → delete a project (?force=true query supported)
router.route("/:id")
    .get(getProject)
    .patch(restrictTo('admin', 'team_lead'), updateProject)
    .delete(restrictTo('admin'), deleteProject)

// admin: change team of a project
// GET /api/v1/projects/:id/change-team
router.patch('/:id/change-team', restrictTo('admin'), changeProjectTeam);

// admin: active a project
// GET /api/v1/projects/:id/activate
router.patch('/:id/activate', restrictTo('admin'), activeProject);

// admin/ team_lead/ member: get issues of a project
// GET /api/v1/projects/:id/issues
router.get('/:id/issues', getProjectIssues);

module.exports = router;