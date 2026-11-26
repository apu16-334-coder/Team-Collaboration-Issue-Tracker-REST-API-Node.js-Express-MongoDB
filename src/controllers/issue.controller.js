const Projects = require("../models/project.model.js")
const Issues = require("../models/issue.model.js")
const catchAsync = require('../utils/catchAsync.js')
const AppError = require("../utils/AppError.js");
const ApiFeatures = require("../utils/apiFeatures.js");
const filtered = require("../utils/filtered.js");
const stripOperators = require("../utils/stripOperators.js")

/** 
 * @typedef {import('express').RequestHandler} RequestHandler
 */

/**
 * createIssue
 * (team_lead, member): create a new issue
 * POST /api/v1/issues
 */
const createIssue = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // If request body is invalid
        if (!req.body) return next(new AppError(400, 'Not valid request body'));

        let allowedFields = [];
        // if user is not member
        if (req.user.role !== 'member') {
            allowedFields = ['title', 'description', 'priority', 'type', 'project', 'assignedTo', 'dueDate'];
        } else {
            allowedFields = ['title', 'description', 'priority', 'type', 'project', 'assignedTo'];
        }

        // filtered allowed fields which are available
        const filteredBody = filtered(req.body, ...allowedFields)

        // check if project is here
        if (filteredBody.project) {
            // Find project
            const project = await Projects.findById(filteredBody.project)
                .populate('team', 'title teamLead members');

            if (!project || project.status === 'archived' || project.status === 'cancelled') return next(new AppError(404, 'Project is not found'));

            // if logged user is team lead but not of selected project team
            if (req.user.role === 'team_lead' && project.team?.teamLead?.toString() !== req.user.id) return next(new AppError(403, 'Team lead can create issue only for his project'));

            // if logged user is member but not of selected project team
            if (req.user.role === 'member' && !project.team?.members.includes(req.user.id)) {
                return next(new AppError(403, 'Member can create issue only for his project'));
            }

            // if assigned to is there
            if (filteredBody.assignedTo) {
                // if logged user is memebr and not assigned himself or herself
                if (req.user.role === 'member' && filteredBody.assignedTo.toString() !== req.user.id) return next(new AppError(400, 'Member can assigned issue only to himself or herself'));

                // Team lead can assign only the team member of selected project
                if (!project.team?.members.includes(filteredBody.assignedTo)) {
                    return next(new AppError(400, 'Only team member of selected project can assign for issue'));
                }
            }
        }

        filteredBody.createdBy = req.user.id;

        const issue = await Issues.create(filteredBody);

        res.status(201).json({
            success: true,
            data: issue
        })
    }
)

/**
 * getAllIssues
 * Admin-only: get all the issues
 * GET /api/v1/projects
 */
const getAllIssues = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // filtered req.query allowedFields
        const filteredQueryParams = filtered(req.query, 'status', 'priority', 'type', 'project', 'assignedTo', 'createdBy', 'dueDate', 'page', 'limit', 'sort', 'search');

        const stripedOperatorQueryParams = stripOperators(filteredQueryParams);

        const features = new ApiFeatures(Issues.find(), stripedOperatorQueryParams)
            .filter()
            .search('title', 'description')
            .sort('createdAt', '-createdAt', 'updatedAt', '-updatedAt', 'dueDate', '-dueDate')
            .pagination()

        // execute query 
        const issues = await features.query.populate([
            { path: 'project', select: 'title status' },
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

/**
 * getIssue
 * (admin | team_lead of team | member): get a particular issue by id
 * GET /api/v1/projects/:id
 */
const getIssue = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find issue
        const issue = await Issues.findById(req.params.id)
            .populate([
                {
                    path: 'project', select: 'title status', populate: {
                        path: 'team',
                        select: 'title teamLead members'
                    },

                },
                { path: 'assignedTo', select: 'name email isActive' },
                { path: 'createdBy', select: 'name email isActive' },
            ]);

        if (!issue) return next(new AppError(404, 'issue is not found'));

        // if logged user is not admin
        if (req.user.role !== 'admin') {
            // if project is cancelled or archived
            if (issue.project.status === 'archived' || issue.project.status === 'cancelled') return next(new AppError(404, 'issue is not found'));
        }

        // then if issue is cancelled and logged user is member
        if (issue.status === 'cancelled' && req.user.role === 'member') return next(new AppError(404, 'issue is not found'));

        // if logged user is not team lead of this issue project team
        if (req.user.role === 'team_lead' && issue.project.team?.teamLead?.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can get his or her teams projects issues only'));
        }

        // if logged user is not assigned to this issue
        if (req.user.role === 'member' && !issue.project.team?.members.includes(req.user.id)) {
            return next(new AppError(403, 'Member can get his or her teams projects issues only'));
        }

        res.status(200).json({
            success: true,
            data: issue
        })
    }
)

/**
 * updateIssue
 * (team_lead, member) : update a particular issue by id.(assignedTo member can update status only)
 * PATCH /api/v1/teams/:id
 */
const updateIssue = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find issue
        const issue = await Issues.findById(req.params.id)
            .populate({
                path: 'project', select: 'team status', populate: {
                    path: 'team',
                    select: 'title teamLead members'
                }
            });

        if (!issue) return next(new AppError(404, 'issue is not found'));

        // If the project of the issue cancelled or archived 
        if (issue.project.status === 'cancelled' || issue.project.status === 'archived') return next(new AppError(404, 'issue is not found'));

        // then if issue is cancelled
        if (issue.status === 'cancelled') {
            const errArray = req.user.role === 'member'
                ? [404, 'issue is not found']
                : [400, `Issue is ${issue.status}`];

            return next(new AppError(errArray[0], errArray[1]));
        }

        // if logged user is not team lead of this issue project team
        if (req.user.role === 'team_lead' && issue.project.team?.teamLead?.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can update only his or her teams projects issues'));
        }

        // if logged user is not assigned to this issue
        if (req.user.role === 'member' && issue.assignedTo?.toString() !== req.user.id) {
            return next(new AppError(403, 'Member can update only the issues if he or she is assigned to this issue'));
        }

        // If request body is invalid
        if (!req.body) return next(new AppError(400, 'Not valid request body'));

        // define allowed fields
        let allowedFields = [];

        // if user is not member
        if (req.user.role !== 'member') {
            allowedFields = ['title', 'description', 'status', 'priority', 'type', 'project', 'assignedTo', 'dueDate'];
        } else if (req.user.id === issue.createdBy.toString()) {
            allowedFields = ['title', 'description', 'status', 'priority', 'type', 'project'];
        } else if (req.user.id === issue.assignedTo?.toString()) {
            allowedFields = ['status']
        }

        // filtered allowed fields which are available
        const filteredBody = filtered(req.body, ...allowedFields)

        if (Object.keys(filteredBody).length === 0) return next(new AppError(400, "No valid fields to update"));

        // check if project is here
        if (filteredBody.project) {
            // Find project
            const project = await Projects.findById(filteredBody.project)
                .populate('team', 'title teamLead members');

            if (!project || project.status === 'archived' || project.status === 'cancelled') return next(new AppError(404, 'Project is not found'));

            // if logged user is team lead but not of selected project team
            if (req.user.role === 'team_lead' && project.team?.teamLead?.toString() !== req.user.id) return next(new AppError(403, 'Team lead can add issue only to his projects'));

            // if logged user is member but not of selected project team
            if (req.user.role === 'member' && !project.team?.members.includes(req.user.id)) {
                return next(new AppError(403, 'Member can add issue only those projects he or she belongs'));
            }

            // if assigned to is there
            if (filteredBody.assignedTo) {
                // Team lead can assign only the team member of selected project
                if (!project.team?.members.includes(filteredBody.assignedTo)) {
                    return next(new AppError(400, 'Only team member of selected project can assign for issue'));
                }
            }
        } else if (filteredBody.assignedTo) { // if only assignedTo is there
            // Team lead can assign only the team member of selected project
            if (!issue.project.team?.members.includes(filteredBody.assignedTo)) {
                return next(new AppError(400, 'Only team member of selected project can assign for issue'));
            }
        }

        // if status is there 
        if (filteredBody.status) {
            const allowedStatus = req.user.role !== 'member'
                ? ['open', 'in_progress', 'done', 'in_review', 'closed']
                : ['open', 'in_progress', 'done'];
            // the if status is not allowed
            if (!allowedStatus.includes(filteredBody.status)) return next(new AppError(400, `In this route, ${req.user.role} can only set status as ${allowedStatus.join(', ')}`))
        }

        const updatedIssue = await Issues.findByIdAndUpdate(
            req.params.id,
            filteredBody,
            { returnDocument: 'after', runValidators: true }
        ).populate([
            { path: 'project', select: 'title team' },
            { path: 'assignedTo', select: 'name email isActive' }
        ]);

        res.status(200).json({
            success: true,
            data: updatedIssue
        })
    }
)

/**
 * deleteIssue
 * team_lead only: delete a particular issue by id
 * DELETE /api/v1/issues/:id
 */
const deleteIssue = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find Team
        const issue = await Issues.findById(req.params.id)
            .populate(
                {
                    path: 'project', select: 'title team status', populate: {
                        path: 'team',
                        select: 'title teamLead'
                    }
                }
            );
        if (!issue) return next(new AppError(404, 'issue is not found'));

        // If the project of the issue cancelled or archived 
        if (issue.project.status === 'cancelled' || issue.project.status === 'archived') return next(new AppError(404, 'issue is not found'));

        // If issue is cancelled
        if (issue.status === 'cancelled') return next(new AppError(400, `issue is already cancelled`));

        // if logged user is not team lead of this issue project team
        if (req.user.role === 'team_lead' && issue.project.team?.teamLead?.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can delete only his her teams projects issues'));
        }

        issue.status = 'cancelled';

        await issue.save();
        res.status(204).send();
    }
)

/**
 * reopenIssue
 * team_lead only: delete a particular issue by id
 * DELETE /api/v1/issues/:id/re-open
 */
const reopenIssue = catchAsync(
    /** @type {RequestHandler} */
    async (req, res, next) => {
        // Find Team
        const issue = await Issues.findById(req.params.id)
            .populate(
                {
                    path: 'project', select: 'title team status', populate: {
                        path: 'team',
                        select: 'title teamLead'
                    }
                }
            );
        if (!issue) return next(new AppError(404, 'issue is not found'));

        // If the project of the issue cancelled or archived 
        if (issue.project.status === 'cancelled' || issue.project.status === 'archived') return next(new AppError(404, 'issue is not found'));

        // If issue is cancelled
        if (issue.status !== 'cancelled') return next(new AppError(400, `issue is not already cancelled`));

        // if logged user is not team lead of this issue project team
        if (req.user.role === 'team_lead' && issue.project.team?.teamLead?.toString() !== req.user.id) {
            return next(new AppError(403, 'Team lead can delete only his her teams projects issues'));
        }

        issue.status = 'open';

        await issue.save();
        res.status(204).send();
    }
)



module.exports = {
    createIssue,
    getAllIssues,
    getIssue,
    updateIssue,
    deleteIssue,
    reopenIssue,
};