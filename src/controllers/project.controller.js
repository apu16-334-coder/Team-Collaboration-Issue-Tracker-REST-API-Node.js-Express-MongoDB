const Teams = require("../models/team.model.js")
const Projects = require("../models/project.model.js")
const Issues = require("../models/issue.model.js")
const catchAsync = require('../utils/catchAsync.js')
const AppError = require("../utils/AppError.js");
const ApiFeatures = require("../utils/apiFeatures.js");
const filtered = require("../utils/filtered.js");
const stripOperators = require("../utils/stripOperators.js")
const mongoose = require("mongoose");
const abortAndNext = require('../utils/abortAndNext.js');

/**
 * @typedef {import('express').RequestHandler} RequestHandler
 */

/**
 * createProject
 * team_lead only: create a new prject
 * POST /api/v1/projects
 */
const createProject = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // If request body is invalid
        if (!req.body) return next(new AppError(400, 'Not valid request body'));

        const filteredBody = filtered(req.body, 'title', 'description', 'team', 'dueDate');

        // check if team is here
        if (filteredBody.team) {
            // find team
            const team = await Teams.findById(filteredBody.team).select('teamLead isActive');
            if (!team || !team.isActive) return next(new AppError(404, 'Team is not found'));

            // if team_lead create project for other's team
            if (req.user.role === 'team_lead' && team.teamLead?.toString() !== req.user.id) return next(new AppError(400, 'TeamLead can create project only for his teams'));
        } else {
            return next(new AppError(400, 'Team is required'));
        }

        // set logged user as createdBy 
        filteredBody.createdBy = req.user.id;

        const project = await Projects.create(filteredBody);

        res.status(201).json({
            success: true,
            data: project
        })
    }
)

/**
 * GetAllProjects
 * Admin-only: get all the projects
 * GET /api/v1/projects
 */
const getAllProjects = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // filtered req.query allowedFields
        const filteredQueryParams = filtered(req.query, 'status', 'team', 'createdBy', 'dueDate', 'page', 'limit', 'sort', 'search');

        const stripedOperatorQueryParams = stripOperators(filteredQueryParams);

        const features = new ApiFeatures(Projects.find(), stripedOperatorQueryParams)
            .filter()
            .search('title', 'description')
            .sort('createdAt', '-createdAt', 'updatedAt', '-updatedAt', 'dueDate', '-dueDate')
            .pagination()

        // execute query 
        const projects = await features.query.populate('team', 'title isActive');

        // count total without pagination
        const total = await Projects.countDocuments(features.getQueryObjForCount());

        // Send response meta-data for pagination
        res.status(200).json({
            success: true,
            results: projects.length,
            total,
            page: features.page,
            limit: features.limit,
            data: projects
        })
    }
)

/**
 * getProject
 * (admin | team_lead of team | member): get a particular project by id
 * GET /api/v1/projects/:id
 */
const getProject = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find project
        const project = await Projects.findById(req.params.id)
            .populate([
                {
                    path: 'team', select: 'title isActive teamLead members',
                    populate: [
                        { path: 'teamLead', select: 'name email isActive' },
                        { path: 'members', select: 'name email isActive' },
                    ]
                },
                { path: 'createdBy', select: 'name email isActive' },
            ]);

        if (!project) return next(new AppError(404, 'project is not found'));

        // if logged user is not admin
        if (req.user.role !== 'admin') {
            // if project is cancelled or archived
            if (project.status === 'archived' || project.status === 'cancelled') return next(new AppError(404, 'project is not found'));
        }

        // if logged user is not team lead of this project team
        if (req.user.role === 'team_lead' && project.team?.teamLead?.id.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can get his or her teams projects only'));
        }

        // getting Ids of team members of project
        const membersIds = project.team?.members.map(m => m.id) ?? [];

        // if logged user is not member of this project team
        if (req.user.role === 'member' && !membersIds.includes(req.user.id)) {
            return next(new AppError(403, 'member can get his or her teams projects only'));
        }

        res.status(200).json({
            success: true,
            data: project
        })
    }
)

/**
 * updateProject
 * (admin, team_lead) : update a particular project by id.(team_lead can update title, description and status only)
 * PATCH /api/v1/projects/:id
 */
const updateProject = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find team
        const project = await Projects.findById(req.params.id).populate('team', 'teamLead');
        if (!project) return next(new AppError(404, 'Project is not found'));

        // then if project is archived or cancelled
        if (project.status === 'archived' || project.status === 'cancelled') {
            // if logged user is not admin
            const errAraay = req.user.role !== 'admin'
                ? [404, 'Project is not found']
                : [400, `Project is ${project.status}`];

            return next(new AppError(errAraay[0], errAraay[1]));
        }

        // if logged user is not team lead of the team of project
        if (req.user.role === 'team_lead' && project.team?.teamLead?.toString() !== req.user.id) return next(new AppError(403, 'Team lead can update his her teams projects only'));

        // If request body is invalid
        if (!req.body) return next(new AppError(400, 'Not valid request body'));

        // allowed fields to update
        let allowedFields = req.user.role === 'admin'
            ? ['dueDate']
            : ['title', 'description', 'status']

        // Filterd allowed fields which are available 
        const filteredBody = filtered(req.body, ...allowedFields);

        if (Object.keys(filteredBody).length === 0) return next(new AppError(400, "No valid fields to update"));

        // if status is here
        if (filteredBody.status) {
            const allowedStatus = ['planning', 'active', 'on_hold', 'completed']
            // the if status is not allowed
            if (!allowedStatus.includes(filteredBody.status)) return next(new AppError(400, `Only status can set as ${allowedStatus.join(', ')}`))
        }

        if (filteredBody.team === null) {
            filteredBody.status = 'on_hold'
        }

        const updatedProject = await Projects.findByIdAndUpdate(
            req.params.id,
            filteredBody,
            { returnDocument: 'after', runValidators: true }
        ).populate('team', 'title')

        res.status(200).json({
            success: true,
            data: updatedProject
        })
    }
)

/**
 * changeProjectTeam
 * admin only : change team of  a particular project by id.
 * PATCH /api/v1/projects/:id/change-team
 */
const changeProjectTeam = async (req, res, next) => {
    const session = await mongoose.startSession();
    try {
        // start the session
        session.startTransaction();

        // Find team
        const project = await Projects.findById(req.params.id).populate('team', 'teamLead').session(session);
        if (!project) return abortAndNext(session, next, new AppError(404, 'Project is not found'));

        // then if project is archived or cancelled
        if (project.status === 'archived' || project.status === 'cancelled') return abortAndNext(session, next, new AppError(400, `Project is ${project.status}`));

        // If request body is invalid
        if (!req.body) return abortAndNext(session, next, new AppError(400, 'Not valid request body'));

        // Filterd allowed fields which are available 
        const filteredBody = filtered(req.body, 'team');

        if (filteredBody.team === undefined) return abortAndNext(session, next, new AppError(400, 'Team is required'));

        // check if team is here
        if (filteredBody.team) {
            // find team
            const team = await Teams.findById(filteredBody.team).select('isActive').session(session);
            if (!team) return abortAndNext(session, next, new AppError(404, 'Team is not found'));

            // If team is not active
            if (!team.isActive) return abortAndNext(session, next, new AppError(400, 'Team is not active'));

            if (project.team === null && project.status === 'on_hold') filteredBody.status = 'active';
        }

        if (filteredBody.team === null) {
            filteredBody.status = 'on_hold'
        }

        await Issues.updateMany(
            {
                status: { $nin: ['completed'] },
                project: project.id
            },
            { assignedTo: null },
            { session }
        )

        const updatedProject = await Projects.findByIdAndUpdate(
            req.params.id,
            filteredBody,
            { new: true, runValidators: true, session }
        ).populate('team', 'title')

        await session.commitTransaction();

        res.status(200).json({
            success: true,
            data: updatedProject
        })
    } catch (err) {
        console.log("yess.....")
        await session.abortTransaction(); // ← rollback everything if any operation fails
        next(err)
    } finally {
        await session.endSession(); // ← always end session
    }
}


/**
 * deleteProject
 * admin only: delete a particular project by id
 * DELETE /api/v1/projects/:id(?force=true query supported)
 */
const deleteProject = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find Team
        const project = await Projects.findById(req.params.id)
        if (!project) return next(new AppError(404, 'project is not found'));

        if (project.status === 'archived' || project.status === 'cancelled') return next(new AppError(400, `project is already ${project.status}`));

        if (project.status !== 'completed' && !req.query.force) return next(new AppError(400, 'Project is not complete yet'));

        project.status = req.query.force && project.status !== 'completed'
            ? "cancelled"
            : "archived"

        await project.save();
        res.status(204).send();
    }
)

/**
 * activeProject
 * admin only: active cancelled project by id
 * patch /api/v1/projects/:id/activate
 */
const activeProject = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find Team
        const project = await Projects.findById(req.params.id)
        if (!project) return next(new AppError(404, 'project is not found'));

        if (project.status !== 'cancelled') return next(new AppError(400, `project is ${project.status}`));

        project.status = 'active';

        await project.save();
        res.status(204).send();
    }
)

/**
 * getProjectIssues
 * (admin | team_lead | team members) : Get all the issues of a particular project
 * GET /api/v1/projects/:id/issues
 */
const getProjectIssues = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find project
        const project = await Projects.findById(req.params.id)
            .populate('team', 'title teamLead members');

        if (!project) return next(new AppError(404, 'project is not found'));

        // if logged user is not admin
        if (req.user.role !== 'admin') {
            // if project is cancelled or archived
            if (project.status === 'archived' || project.status === 'cancelled') return next(new AppError(404, 'project is not found'));
        }

        // if logged user is not team lead of this project team
        if (req.user.role === 'team_lead' && project.team?.teamLead?.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can get his or her teams projects issues only'));
        }

        // if logged user is not member of this project team
        if (req.user.role === 'member' && !project.team?.members.includes(req.user.id)) {
            return next(new AppError(403, 'member can get his or her teams projects issues only'));
        }

        // whitelist of allowedfields
        const whiteList = req.user.role === 'member'
            ? ['status', 'priority', 'type', 'assignedTo', 'dueDate', 'page', 'limit', 'sort', 'search']
            : ['status', 'priority', 'type', 'assignedTo', 'createdBy', 'dueDate', 'page', 'limit', 'sort', 'search']
        // filtered req.query allowedFields
        const filteredQueryParams = filtered(req.query, ...whiteList);

        const stripedOperatorQueryParams = stripOperators(filteredQueryParams);

        if (req.user.role === 'member' && stripedOperatorQueryParams.assignedTo) {
            if (stripedOperatorQueryParams.assignedTo !== req.user.id) {
                delete stripedOperatorQueryParams.assignedTo;
            }
        }

        const queryConditionsObj = req.user.role !== 'member'
            ? { project: project.id }
            : { project: project.id, status: { $nin: ['cancelled'] } }

        const filterBlackList = req.user.role !== 'admin' ? ['cancelled', 'archived'] : [];

        const features = new ApiFeatures(Issues.find(queryConditionsObj), stripedOperatorQueryParams)
            .filter(...filterBlackList)
            .search('title', 'description')
            .sort('createdAt', '-createdAt', 'updatedAt', '-updatedAt', 'dueDate', '-dueDate')
            .pagination()


        // execute query 
        const issues = await features.query.populate([
            { path: 'project', select: 'title' },
            { path: 'assignedTo', select: 'name email isActive' }
        ]);

        // count total without pagination
        const total = await Issues.countDocuments(features.getQueryObjForCount());

        // Send response meta-data for pagination
        res.status(200).json({
            success: true,
            results: issues.length,
            total,
            page: features.page,
            limit: features.limit,
            data: issues
        })
    }
)

module.exports = {
    createProject,
    getAllProjects,
    getProject,
    updateProject,
    deleteProject,
    getProjectIssues,
    activeProject,
    changeProjectTeam,
};