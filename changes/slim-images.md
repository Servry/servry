---
type: added
pr: 54
breaking: false
---
Build a container image with only the modules you need: `docker build -f Containerfile --build-arg SERVRY_MODULES=case-management,tmf-api .` leaves the code of the other modules out of the image and makes the selection the image's default. `node apps/server/src/main.ts modules` lists modules that are not in the image as not installed, and selecting one stops the start with a clear message.
