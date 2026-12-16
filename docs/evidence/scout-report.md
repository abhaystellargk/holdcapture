

<style>
.markdown-body table {min-width: 100%;width: 100%;display: table;}
thead {min-width: 100%;width: 100%;}
th {min-width: 60%;width: 60%;}
th:last-child {min-width: 20%;width: 20%;}
th:first-child {min-width: 20%;width: 20%;}
</style>



# Scout Report - Stellar Hack - 2026-12-16

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| hold_capture | Analyzed | 0 | 0 | 0 | 6 | 


Issues found:



- [Storage Change Events](#storage-change-events) (6 results) (Enhancement)



## Best Practices



### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:406:5 - 406:93](contracts/hold_capture/src/lib.rs) |
| 1 | contracts | [lib.rs:438:5 - 438:69](contracts/hold_capture/src/lib.rs) |
| 2 | contracts | [lib.rs:432:5 - 432:71](contracts/hold_capture/src/lib.rs) |
| 3 | contracts | [lib.rs:445:5 - 445:99](contracts/hold_capture/src/lib.rs) |
| 4 | contracts | [lib.rs:412:5 - 417:35](contracts/hold_capture/src/lib.rs) |
| 5 | contracts | [lib.rs:425:5 - 425:97](contracts/hold_capture/src/lib.rs) |


