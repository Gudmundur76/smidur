CREATE TABLE "slug_redirects" (
	"oldSlug" varchar(80) PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
