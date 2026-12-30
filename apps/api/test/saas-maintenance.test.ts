import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceCreate, maintenanceEdit, maintenanceTransition, maintenanceQuery, nextMaintenanceState, sameMaintenanceAudience, mayEditMaintenance, customerMaintenanceFilter } from "../src/modules/saas/saas-maintenance.policy.js";
const base={kind:"ANNOUNCEMENT",priority:"INFO",title:"Information de service",message:"Information destinée aux clients.",audience:"ALL",tenantId:null,startsAt:null,endsAt:null,version:null};
test("publication requires explicit valid transitions and preserves terminal states",()=>{
 assert.equal(nextMaintenanceState("MAINTENANCE","DRAFT","START"),null);
 assert.equal(nextMaintenanceState("MAINTENANCE","DRAFT","PUBLISH"),"PUBLISHED");
 assert.equal(nextMaintenanceState("MAINTENANCE","PUBLISHED","START"),"IN_PROGRESS");
 assert.equal(nextMaintenanceState("MAINTENANCE","IN_PROGRESS","RESOLVE"),"RESOLVED");
 assert.equal(nextMaintenanceState("INCIDENT","RESOLVED","START"),null);
 assert.equal(nextMaintenanceState("ANNOUNCEMENT","PUBLISHED","START"),null);
 assert.equal(nextMaintenanceState("RELEASE","DRAFT","CANCEL"),"CANCELLED");
 assert.equal(mayEditMaintenance("CANCELLED"),false);
});
test("target, schedule and release details are validated",()=>{
 assert.ok(maintenanceCreate.safeParse(base).success);
 assert.ok(!maintenanceCreate.safeParse({...base,audience:"TENANT"}).success);
 assert.ok(!maintenanceCreate.safeParse({...base,kind:"MAINTENANCE"}).success);
 assert.ok(!maintenanceCreate.safeParse({...base,kind:"MAINTENANCE",startsAt:"2026-12-31T12:00:00Z",endsAt:"2026-12-31T11:00:00Z"}).success);
 assert.ok(maintenanceCreate.safeParse({...base,kind:"MAINTENANCE",startsAt:"2026-12-31T12:00:00Z",endsAt:"2026-12-31T13:00:00Z"}).success);
 assert.ok(!maintenanceCreate.safeParse({...base,kind:"RELEASE"}).success);
 assert.ok(maintenanceCreate.safeParse({...base,kind:"RELEASE",version:"1.4.0"}).success);
 assert.ok(!maintenanceCreate.safeParse({...base,status:"PUBLISHED"}).success);
});
test("published scope cannot be changed, revision is mandatory",()=>{
 assert.ok(sameMaintenanceAudience({kind:"ANNOUNCEMENT",audience:"TENANT",tenantId:"abc"},{kind:"ANNOUNCEMENT",audience:"TENANT",tenantId:"abc"}));
 assert.ok(!sameMaintenanceAudience({kind:"ANNOUNCEMENT",audience:"TENANT",tenantId:"abc"},{kind:"ANNOUNCEMENT",audience:"TENANT",tenantId:"def"}));
 assert.ok(!sameMaintenanceAudience({kind:"ANNOUNCEMENT",audience:"ALL"},{kind:"RELEASE",audience:"ALL"}));
 assert.ok(!maintenanceEdit.safeParse(base).success);
 assert.ok(!maintenanceTransition.safeParse({action:"PUBLISH"}).success);
 assert.ok(!maintenanceQuery.safeParse({page:10001}).success);
});
test("customer filter selects published entries for all or the authenticated tenant only",()=>{
 assert.deepEqual(customerMaintenanceFilter("tenant-a"),{publishedAt:{$type:"date"},$or:[{audience:"ALL",tenantId:null},{audience:"TENANT",tenantId:"tenant-a"}]});
});
