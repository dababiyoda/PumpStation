// SPDX-License-Identifier: GPL-3.0-only
pragma solidity 0.8.39;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

abstract contract LocalOnly {
    constructor() {
        require(block.chainid == 31337, "local lab only");
    }
}

// The local bridge checks the pinned Ed25519 signature outside the EVM.
// Only that issuer can mirror a receipt. Holding a credential never grants
// access or funds in the application. The app checks ticket validity itself.
contract LocalPass is LocalOnly, ERC721 {
    address public immutable issuer;
    bytes32 public immutable fingerprint;

    struct Record {
        address holder;
        uint64 units;
        uint64 version;
        bytes32 issued;
        bytes32 consumed;
    }
    mapping(uint256 => Record) public records;
    mapping(bytes32 => bool) public seen;
    event Locked(uint256 tokenId); // ERC-5192
    event Issued(uint256 indexed tokenId, bytes32 commitment);
    event Consumed(uint256 indexed tokenId, bytes32 commitment);

    constructor(bytes32 pin) ERC721("PumpStation local proof", "PSLAB") {
        require(pin != bytes32(0));
        issuer = msg.sender;
        fingerprint = pin;
    }

    modifier attested(bytes32 commitment) {
        require(msg.sender == issuer, "issuer only");
        require(commitment != bytes32(0) && !seen[commitment], "receipt replay");
        seen[commitment] = true;
        _;
    }

    function tokenFor(bool ticket, bytes32 ref) public view returns (uint256) {
        return uint256(keccak256(abi.encode(fingerprint, ticket, ref)));
    }

    function issue(bool ticket, bytes32 ref, address holder, uint64 units,
                   uint64 version, bytes32 commitment) external attested(commitment) returns (uint256 token) {
        token = tokenFor(ticket, ref);
        require(ref != bytes32(0) && units > 0 && version > 0);
        require(records[token].holder == address(0), "already issued");
        records[token] = Record(holder, units, version, commitment, bytes32(0));
        _mint(holder, token);
        emit Locked(token);
        emit Issued(token, commitment);
    }

    function consume(bytes32 ref, address host, uint64 units, uint64 version,
                     bytes32 commitment) external attested(commitment) returns (uint256 token) {
        token = tokenFor(true, ref); // Work credentials cannot be redeemed.
        Record storage ticket = records[token];
        require(host != address(0) && host != ticket.holder, "invalid host");
        require(ticket.holder != address(0) && ticket.units == units, "ticket mismatch");
        require(version > ticket.version && ticket.consumed == bytes32(0), "invalid check-in");
        ticket.consumed = commitment;
        _burn(token); // Retain the record to reject reissues after use.
        emit Consumed(token, commitment);
    }

    // A refund or gift retires the old ticket. Gift acceptance issues a
    // distinct locked replacement. This contract cannot move money.
    event Invalidated(uint256 indexed tokenId, bytes32 commitment);
    function invalidate(bytes32 ref, uint64 version, bytes32 commitment)
        external attested(commitment) {
        uint256 token = tokenFor(true, ref);
        Record storage ticket = records[token];
        require(ticket.holder != address(0) && version > ticket.version &&
                ticket.consumed == bytes32(0), "not active");
        ticket.consumed = commitment;
        _burn(token);
        emit Invalidated(token, commitment);
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == 0xb45a3c0e || super.supportsInterface(interfaceId);
    }
    function locked(uint256 token) external view returns (bool) {
        _requireOwned(token);
        return true;
    }
    function approve(address, uint256) public pure override { revert("locked"); }
    function setApprovalForAll(address, bool) public pure override { revert("locked"); }
    function _update(address to, uint256 token, address auth) internal override returns (address) {
        require(to == address(0) || _ownerOf(token) == address(0), "locked");
        return super._update(to, token, auth);
    }
}

// Independent escrow rehearsal. A fixed supply of exercise units is accounted
// inside this contract. No token, deposit, withdrawal, external call or oracle.
contract LocalCommitment is LocalOnly {
    enum Stage { Unused, Open, Claimed, Submitted, Disputed, Paid, Refunded }
    struct Job {
        bytes32 terms;
        bytes32 proof;
        address worker;
        uint64 units;
        Stage stage;
    }
    address public immutable poster;
    address public immutable reviewer;
    uint256 public held;
    mapping(address => uint256) public balance;
    mapping(bytes32 => Job) public jobs;
    event Settled(bytes32 indexed ref, address indexed recipient, uint64 units, bool paid);

    constructor(address sponsor, address arbiter) {
        require(arbiter != sponsor && arbiter != address(0) && sponsor != address(0));
        poster = sponsor;
        reviewer = arbiter;
        balance[sponsor] = 50000;
    }

    function reserve(bytes32 ref, bytes32 terms, uint64 units) external {
        require(msg.sender == poster && ref != bytes32(0) && terms != bytes32(0));
        require(jobs[ref].stage == Stage.Unused && units > 0 && units <= balance[poster]);
        balance[poster] -= units;
        held += units;
        jobs[ref] = Job(terms, bytes32(0), address(0), units, Stage.Open);
    }

    function claim(bytes32 ref, bytes32 terms) external {
        Job storage j = jobs[ref];
        require(msg.sender != poster && msg.sender != reviewer);
        require(j.stage == Stage.Open && terms == j.terms);
        j.worker = msg.sender;
        j.stage = Stage.Claimed;
    }

    function submit(bytes32 ref, bytes32 proof) external {
        Job storage j = jobs[ref];
        require(msg.sender == j.worker && j.proof == bytes32(0) && proof != bytes32(0));
        require(j.stage == Stage.Claimed || j.stage == Stage.Disputed);
        j.proof = proof;
        if (j.stage == Stage.Claimed) j.stage = Stage.Submitted;
    }

    function dispute(bytes32 ref) external {
        Job storage j = jobs[ref];
        require(msg.sender == poster || msg.sender == j.worker);
        require(j.stage == Stage.Claimed || j.stage == Stage.Submitted);
        j.stage = Stage.Disputed;
    }

    function settle(bytes32 ref, bool payWorker) external {
        Job storage j = jobs[ref];
        if (j.stage == Stage.Disputed) {
            require(msg.sender == reviewer, "independent review required");
        } else if (payWorker) {
            require(msg.sender == poster && j.stage == Stage.Submitted);
        } else {
            require((msg.sender == poster && j.stage == Stage.Open) ||
                    (msg.sender == j.worker && j.stage == Stage.Claimed));
        }
        require(!payWorker || j.proof != bytes32(0), "proof required");
        j.stage = payWorker ? Stage.Paid : Stage.Refunded;
        held -= j.units;
        address recipient = payWorker ? j.worker : poster;
        balance[recipient] += j.units;
        emit Settled(ref, recipient, j.units, payWorker);
    }
}

// Group spending rehearsal. Each fixture has a bounded roster, finite test
// balances and at most one open allocation. The payee cannot vote.
contract LocalTreasury is LocalOnly {
    enum Status { Unused, Open, Paid, Rejected, Expired }
    struct Proposal {
        address recipient;
        uint64 units;
        uint256 deadline;
        uint8 electorate;
        uint8 threshold;
        uint8 yes;
        uint8 no;
        Status status;
    }
    address public immutable founder;
    address[] private members;
    uint256 public pool;
    bytes32 public active;
    mapping(address => bool) public member;
    mapping(address => bool) public invited;
    mapping(address => bool) public participant;
    mapping(address => uint256) public balance;
    mapping(bytes32 => Proposal) public proposals;
    mapping(bytes32 => mapping(address => bool)) public eligible;
    mapping(bytes32 => mapping(address => bool)) public voted;
    event Allocated(bytes32 indexed ref, address indexed recipient, uint64 units);

    constructor(address[] memory roster) {
        require(roster.length >= 3 && roster.length <= 16);
        for (uint256 i; i < roster.length; ++i) {
            address actor = roster[i];
            require(actor != address(0) && !participant[actor]);
            participant[actor] = true;
            balance[actor] = 10000;
        }
        founder = roster[0];
        member[founder] = true;
        members.push(founder);
    }

    function invite(address actor) external {
        require(msg.sender == founder && participant[actor] && !member[actor] && !invited[actor]);
        invited[actor] = true;
    }

    function join() external {
        require(invited[msg.sender]);
        invited[msg.sender] = false;
        member[msg.sender] = true;
        members.push(msg.sender);
    }

    function contribute(uint64 units) external {
        require(members.length >= 2 && member[msg.sender] && units > 0 && units <= balance[msg.sender]);
        balance[msg.sender] -= units;
        pool += units;
    }

    function propose(bytes32 ref, address recipient, uint64 units) external {
        require(member[msg.sender] && participant[recipient] && units > 0 && units <= pool);
        require(active == bytes32(0) && ref != bytes32(0) && proposals[ref].status == Status.Unused);
        uint8 total;
        for (uint256 i; i < members.length; ++i) {
            if (members[i] != recipient) {
                eligible[ref][members[i]] = true;
                ++total;
            }
        }
        require(total >= 2);
        active = ref;
        proposals[ref] = Proposal(recipient, units, block.timestamp + 1 days,
            total, total / 2 + 1, 0, 0, Status.Open);
    }

    function vote(bytes32 ref, bool yes) external {
        Proposal storage p = proposals[ref];
        require(active == ref && p.status == Status.Open && block.timestamp < p.deadline);
        require(eligible[ref][msg.sender] && !voted[ref][msg.sender]);
        voted[ref][msg.sender] = true;
        if (yes) ++p.yes;
        else ++p.no;
        if (p.yes >= p.threshold) {
            p.status = Status.Paid;
            active = bytes32(0);
            pool -= p.units;
            balance[p.recipient] += p.units;
            emit Allocated(ref, p.recipient, p.units);
        } else if (p.electorate - p.no < p.threshold) {
            p.status = Status.Rejected;
            active = bytes32(0);
        }
    }

    function expire(bytes32 ref) external {
        Proposal storage p = proposals[ref];
        require(member[msg.sender] && active == ref && p.status == Status.Open);
        require(block.timestamp >= p.deadline);
        p.status = Status.Expired;
        active = bytes32(0);
    }
}
